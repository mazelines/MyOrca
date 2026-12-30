import {join} from 'node:path';

// Project metadata only. In particular, neither the JSON request text nor a
// message body, task spec, event note or dispatch brief may leave SQLite.
const REQUEST_LIMIT = 1000, ITEM_LIMIT = 2000, WORKER_LIMIT = 1000;
const tables = db => new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table','view')").all().map(r=>r.name));
function limited(db, sql, limit, name, warnings) {
  const rows=db.prepare(sql+' LIMIT ?').all(limit+1);
  if(rows.length>limit) {
    warnings.push(name+' 최근 '+limit+'건으로 제한');
    rows.pop();
  }
  return rows;
}

function readRequests(db, names, warnings) {
  // One row per request. Missing messages must not drop group routes. Scalar
  // lookups and EXISTS also avoid multiplying rows on old/duplicate relations.
  const has=name=>{
    if(names.has(name)) return true;
    warnings.push(name+' 없음 · 요청 일부 정보 미확인');
    return false;
  };
  const messages=has('messages');
  const run=messages && has('runs');
  const outcomes=has('bot_request_outcomes'), open=has('open_bot_requests');
  let provenance='NULL';
  if(names.has('message_dispatch_provenance') && names.has('dispatch_contexts')) {
    try {
      db.prepare('SELECT id,assignee_orca_session_id FROM dispatch_contexts LIMIT 0');
      db.prepare('SELECT message_id, dispatch_id FROM message_dispatch_provenance LIMIT 0');
      provenance=`(SELECT CASE WHEN count(DISTINCT d.assignee_orca_session_id)=1
        THEN min(d.assignee_orca_session_id) END FROM message_dispatch_provenance p
        JOIN dispatch_contexts d ON d.id=p.dispatch_id WHERE p.message_id=b.message_id)`;
    } catch { warnings.push('워커 발신 정보 미지원'); }
  }
  return limited(db,`WITH b AS (
      SELECT message_id, purpose, created_at, from_bot_id, to_bot_id,
        CASE WHEN json_valid(record) THEN record END record
      FROM bot_requests
    )
    SELECT b.message_id id, b.purpose kind, b.created_at at,
      b.from_bot_id sender, b.to_bot_id recipient, m.subject, m.id IS NULL missingMessage,
      coalesce(nullif(json_extract(b.record,'$.group.sourceSessionId'),''),
        CASE WHEN m.from_handle GLOB 'orca_session_id:*' THEN substr(m.from_handle,17) END,
        ${provenance}) src,
      coalesce(nullif(json_extract(b.record,'$.group.targetSessionId'),''),
        ${run?"(SELECT coordinator_orca_session_id FROM runs r WHERE m.to_handle='run:'||r.id LIMIT 1)":"NULL"},
        CASE WHEN m.to_handle GLOB 'orca_session_id:*' THEN substr(m.to_handle,17) END) dst,
      coalesce(${outcomes?`(SELECT CASE WHEN count(DISTINCT outcome)=1 THEN min(outcome) ELSE 'unknown' END
         FROM bot_request_outcomes o WHERE o.message_id=b.message_id HAVING count(*)>0)`:'NULL'},
        ${open?`CASE WHEN EXISTS(SELECT 1 FROM open_bot_requests p WHERE p.message_id=b.message_id)
        THEN 'pending' ELSE 'unknown' END`:"'unknown'"}) outcome
    FROM b LEFT JOIN ${messages?'messages':'(SELECT NULL id,NULL subject,NULL from_handle,NULL to_handle,NULL sequence)'} m
      ON m.id=b.message_id
    ORDER BY b.created_at DESC,m.sequence DESC,b.message_id DESC`,REQUEST_LIMIT,'요청',warnings);
}

// Keep a useful reason without copying potentially confidential free text.
function readItems(db, names, warnings) {
  const columns=new Set(db.prepare('PRAGMA table_info(items)').all().map(c=>c.name));
  const canLink=columns.has('uid');
  const items=limited(db,`SELECT ${canLink?'uid':'NULL uid'},owner_bot_id botId, chat_id sessionId,
    number,title,status,updated_at updated FROM items ORDER BY updated_at DESC,number DESC`,ITEM_LIMIT,'작업',warnings);
  const index=new Map(items.map(item=>[item.uid,item]));
  if(canLink && names.has('item_events') && columns.has('wait_event')) {
    try {
      const reasons=db.prepare(`WITH waits AS (
        SELECT i.uid,CASE WHEN json_valid(e.data) THEN json_extract(e.data,'$.note') END note
        FROM items i JOIN item_events e ON e.id=i.wait_event AND e.item_uid=i.uid
        WHERE i.status='waiting' AND e.kind='status')
        SELECT uid, CASE
          WHEN note LIKE '%승인%' OR note LIKE '%approval%' THEN '승인 대기'
          WHEN note LIKE '%검토%' OR note LIKE '%review%' THEN '검토 대기'
          WHEN note LIKE '%응답%' OR note LIKE '%답변%' OR note LIKE '%reply%' THEN '응답 대기'
          WHEN note LIKE '%병합%' OR note LIKE '%merge%' THEN '병합 대기'
          WHEN note LIKE '%결정%' OR note LIKE '%decision%' THEN '결정 대기'
          WHEN note LIKE '%확인%' OR note LIKE '%confirm%' THEN '확인 대기'
          WHEN note IS NOT NULL THEN '기타 사유 · 원문 비공개' END reason FROM waits`).all();
      for(const {uid,reason} of reasons) if(index.has(uid) && reason) index.get(uid).reason=reason;
    } catch { warnings.push('대기 사유 조회 실패'); }
  }
  if(canLink && names.has('item_links')) {
    try {
      const links=db.prepare(`SELECT DISTINCT item_uid uid, kind, ref FROM item_links
        WHERE kind IN ('pr','file') AND length(ref)<=1024 AND item_uid IN
        (SELECT uid FROM items ORDER BY updated_at DESC,number DESC LIMIT ?)
        ORDER BY item_uid,kind DESC,ref`).iterate(ITEM_LIMIT);
      for(const {uid,kind,ref} of links) {
        const item=index.get(uid), display=linkLabel(kind,ref);
        if(item && display) (item.links??=[]).push({kind,display});
      }
    } catch { warnings.push('작업 연결 조회 실패'); }
  }
  for(const item of items) {
    delete item.uid;
    if(item.status==='needs_you') item.reason='사용자 답변 대기';
    if(item.status==='waiting') item.reason??='사유 미확인';
  }
  return items;
}

function linkLabel(kind,ref) {
  if(typeof ref!=='string' || /[\x00-\x1f\u202a-\u202e\u2066-\u2069?&=]/.test(ref)) return;
  if(kind==='pr') {
    const m=ref.match(/^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/pull\/)(\d+)$/i);
    if(m) return m[1]+'#'+m[2];
  } else if(kind==='file' && (!ref.includes('://') || /^(?:url:)?(?:https|file):\/\//i.test(ref))) {
    const name=ref.replace(/\/+$/,'').split(/[\\/]/).pop();
    if(/^[\w\p{L} .()\[\]-]{1,120}$/u.test(name) && !/^\.+$/.test(name)) return name;
  }
}

export function readRecords(DatabaseSync, directory) {
  /** @type {{groups: Array<{id:string,name:string,members:object[]}>,
   * requests: Array<{id:string,src:string|null,dst:string|null,kind:string,outcome:string}>,
   * items: Array<{sessionId:string,status:string,reason?:string}>, workers: object[], warnings: string[]}} */
  const result={groups:[],requests:[],items:[],workers:[],warnings:[]};
  const {warnings}=result;
  function query(file, sections) {
    let db;
    try {
      db=new DatabaseSync(join(directory,file),{readOnly:true});
      db.exec('PRAGMA query_only=ON; BEGIN');
      const names=tables(db);
      for(const [label,fn] of sections) {
        try { fn(db,names); } catch { warnings.push(label+' 조회 실패 · 스키마 확인'); }
      }
    } catch { warnings.push(file+' 조회 실패 · 경로 또는 스키마 확인'); }
    finally { db?.close(); }
  }
  query('orchestration.db',[
    ['그룹',db=>{
      let invalid=0;
      for(const row of db.prepare(`SELECT id,json_extract(record,'$.name') name,
        json_extract(record,'$.members') members FROM bot_groups WHERE json_valid(record) ORDER BY id`).all()) {
        try {
          const members=JSON.parse(row.members).map(({botId,sessionId})=>({botId,sessionId}));
          if(typeof row.name!=='string' || members.some(m=>typeof m.sessionId!=='string')) {
            invalid++;
            continue;
          }
          result.groups.push({id:row.id,name:row.name,members});
        } catch { invalid++; }
      }
      if(invalid || db.prepare('SELECT 1 FROM bot_groups WHERE NOT json_valid(record) LIMIT 1').get())
        warnings.push('일부 그룹 형식 미지원');
    }],
    ['요청',(db,names)=>{result.requests=readRequests(db,names,warnings);}],
    ['워커',(db,names)=>{
      if(!names.has('dispatch_contexts')) { warnings.push('워커 기록 미지원'); return; }
      const cols=new Set(db.prepare('PRAGMA table_info(dispatch_contexts)').all().map(c=>c.name));
      const start=cols.has('dispatched_at')?'dispatched_at':cols.has('created_at')?'created_at':'NULL';
      const end=cols.has('completed_at')?'completed_at':'NULL';
      result.workers=limited(db,`SELECT ${cols.has('id')?'id':'NULL'} id,creator_orca_session_id src,assignee_orca_session_id dst,
        status, ${start} at,${end} ended FROM dispatch_contexts
        WHERE creator_orca_session_id<>'' AND assignee_orca_session_id<>''
        ORDER BY at DESC,${cols.has('id')?'id':'dst'} DESC`,WORKER_LIMIT,'워커 배정',warnings);
    }]
  ]);
  query('bot-items.sqlite',[['작업',(db,names)=>{result.items=readItems(db,names,warnings);}]]);
  return result;
}
