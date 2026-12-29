// Use projections only. Never load message bodies, item descriptions or tool output.
export function readRecords(DatabaseSync, directory) {
  const warnings = [], groups = [], requests = [], items = [];
  function query(file, fn) {
    let db;
    try {
      db = new DatabaseSync(directory + '/' + file, {readOnly:true});
      db.exec('PRAGMA query_only=ON; BEGIN');
      fn(db);
    } catch {
      warnings.push(file + ' 조회 실패 · 경로 또는 스키마 확인');
    } finally { db?.close(); }
  }
  query('orchestration.db', db => {
    for (const row of db.prepare(`SELECT id, json_extract(record,'$.name') name,
      json_extract(record,'$.members') members FROM bot_groups`).all()) {
      groups.push({id:row.id, name:row.name, members:JSON.parse(row.members).map(
        ({botId,sessionId}) => ({botId,sessionId}))});
    }
    requests.push(...db.prepare(`SELECT b.message_id id, b.purpose kind, m.subject,
      b.created_at at, b.from_bot_id sender, b.to_bot_id recipient,
      coalesce(json_extract(b.record,'$.group.sourceSessionId'),
        CASE WHEN m.from_handle LIKE 'orca_session_id:%' THEN substr(m.from_handle,17) END) src,
      coalesce(json_extract(b.record,'$.group.targetSessionId'),r.coordinator_orca_session_id,
        CASE WHEN m.to_handle LIKE 'orca_session_id:%' THEN substr(m.to_handle,17) END) dst,
      coalesce(o.outcome, CASE WHEN p.message_id IS NOT NULL THEN 'pending' ELSE 'unknown' END) outcome
      FROM bot_requests b JOIN messages m ON m.id=b.message_id
      LEFT JOIN runs r ON m.to_handle='run:'||r.id
      LEFT JOIN bot_request_outcomes o ON o.message_id=b.message_id
      LEFT JOIN open_bot_requests p ON p.message_id=b.message_id
      ORDER BY b.created_at DESC, m.sequence DESC LIMIT 1000`).all());
  });
  query('bot-items.sqlite', db => items.push(...db.prepare(`SELECT owner_bot_id botId,
    chat_id sessionId, number, title, status FROM items ORDER BY updated_at DESC LIMIT 2000`).all()));
  return {groups,requests,items,warnings};
}
