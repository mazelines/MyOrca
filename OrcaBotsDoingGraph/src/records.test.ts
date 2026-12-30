import {test,assert} from 'orca/testing';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readRecords} from './records.mjs';
import {buildGraph} from './worker.mjs';

function fixture(setup:(db:DatabaseSync,items:DatabaseSync)=>void) {
  const root=mkdtempSync(join(tmpdir(),'doing-graph-db-'));
  try {
    const db=new DatabaseSync(join(root,'orchestration.db'));
    const items=new DatabaseSync(join(root,'bot-items.sqlite'));
    try {
      db.exec(`
        CREATE TABLE bot_groups(id TEXT,record TEXT);
        CREATE TABLE bot_requests(message_id TEXT PRIMARY KEY,purpose TEXT,from_bot_id TEXT,to_bot_id TEXT,created_at TEXT,record TEXT);
        CREATE TABLE messages(id TEXT PRIMARY KEY,from_handle TEXT,to_handle TEXT,subject TEXT,sequence INTEGER,body TEXT);
        CREATE TABLE runs(id TEXT PRIMARY KEY,coordinator_orca_session_id TEXT);
        CREATE TABLE open_bot_requests(message_id TEXT);
        CREATE TABLE bot_request_outcomes(message_id TEXT,outcome TEXT);
        CREATE TABLE message_dispatch_provenance(message_id TEXT,dispatch_id TEXT);
        CREATE TABLE dispatch_contexts(id TEXT,creator_orca_session_id TEXT,assignee_orca_session_id TEXT,
          status TEXT,dispatched_at TEXT,completed_at TEXT,brief_context TEXT);
        INSERT INTO bot_groups VALUES('g','{"name":"Test","members":[{"botId":"a","sessionId":"a1","extra":"FORBIDDEN"}]}');
        INSERT INTO bot_requests VALUES('m','question','a','b','2025-04-05 02:30:00','{"request":"FORBIDDEN"}');
        INSERT INTO messages VALUES('m','orca_session_id:a1','run:r','subject',1,'FORBIDDEN');
        INSERT INTO runs VALUES('r','b1');
        INSERT INTO open_bot_requests VALUES('m'),('m'),('no-request');
      `);
      items.exec(`
        CREATE TABLE items(uid TEXT PRIMARY KEY,owner_bot_id TEXT,chat_id TEXT,number INTEGER,
          title TEXT,status TEXT,updated_at INTEGER,wait_event INTEGER,description TEXT);
        CREATE TABLE item_events(id INTEGER,item_uid TEXT,kind TEXT,data TEXT);
        CREATE TABLE item_links(item_uid TEXT,kind TEXT,ref TEXT);
        INSERT INTO items VALUES('i','b','b1',5,'task','waiting',1743820200000,3,'FORBIDDEN');
        INSERT INTO item_events VALUES(3,'i','status','{"note":"review FORBIDDEN"}');
        INSERT INTO item_links VALUES('i','pr','org/repo#9'),('i','file','url:https://example.test/FORBIDDEN/src/demo.ts'),
          ('i','file','javascript:FORBIDDEN'),('i','url','https://FORBIDDEN'),
          ('i','pr','https://github.com/a/b/pull/1?token=FORBIDDEN'),('i','file','<div>FORBIDDEN</div>');
      `);
      setup(db,items);
    } finally { db.close();items.close(); }
    const records=readRecords(DatabaseSync,root);
    assert.equal(JSON.stringify(records).includes('FORBIDDEN'),false);
    return records;
  } finally {rmSync(root,{recursive:true,force:true});}
}

test('real SQLite: recover group routes without messages, retain unknown routes, deduplicate joins',()=>{
  const data=fixture(db=>db.exec(`
    INSERT INTO bot_requests VALUES
      ('r1','status','a','b','2025-04-05 02:32:00','{"group":{"sourceSessionId":"a1","targetSessionId":"b1"}}'),
      ('r2','handoff','a','b','2025-04-05 02:31:00','{}'),
      ('r3','question','b','a','2025-04-05 02:33:00','invalid');
    INSERT INTO messages VALUES('r3','orca_session_id:b1','orca_session_id:a1','title',3,'FORBIDDEN');
    INSERT INTO bot_request_outcomes VALUES('r1','posted'),('r1','posted'),('r2','dropped'),('no-request','answered');
  `));
  assert.deepEqual(data.warnings,[]);
  assert.equal(data.requests.length,4);
  const graph=buildGraph([],[],data);
  assert.equal(graph.edges.length,2);
  const edge=graph.edges.find(e=>e.src==='a1');
  assert.equal(edge.dst,'b1');
  assert.equal(edge.history.length,2);
  assert.equal(edge.pending,1);
  assert.equal(edge.history[0].outcome,'posted');
  assert.equal(edge.history[0].missingMessage,true);
  assert.equal(graph.unresolved.length,1);
  assert.equal(graph.unresolved[0].outcome,'dropped');
  assert.equal(graph.nodes.find(n=>n.id==='b1').items[0].reason,'검토 대기');
  assert.deepEqual(graph.nodes.find(n=>n.id==='b1').items[0].links,[
    {kind:'pr',display:'org/repo#9'},{kind:'file',display:'demo.ts'}]);
});

test('real SQLite: missing groups and optional item tables leave requests and tasks intact',()=>{
  const result=fixture((db,items)=>{
    db.exec('DROP TABLE bot_groups; DROP TABLE dispatch_contexts;');
    items.exec('DROP TABLE item_links; DROP TABLE item_events;');
  });
  assert.equal(result.warnings.length,2);
  assert.equal(result.requests.length,1);
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].reason,'사유 미확인');
});
test('real SQLite: missing messages and malformed groups preserve recoverable records',()=>{
  const data=fixture(db=>db.exec(`
    DROP TABLE messages;
    INSERT INTO bot_groups VALUES('bad','{'),('bad-array','{"members":{}}');
    INSERT INTO bot_requests VALUES('m2','handoff','a','b','2025-04-05 02:31:00',
      '{"group":{"sourceSessionId":"a1","targetSessionId":"b1"}}');
  `));
  assert.equal(data.groups.length,1);
  assert.equal(data.requests.length,2);
  assert.equal(data.requests[0].dst,'b1');
  assert.equal(data.warnings.length,2);
});
test('real SQLite: worker provenance, nested workers and unrelated dispatches',()=>{
  const data=fixture(db=>db.exec(`
    INSERT INTO dispatch_contexts VALUES
      ('d','a1','w','completed','2025-04-01 00:00:00','2025-04-01 00:20:00','FORBIDDEN'),
      ('nested','w','w2','dispatched','2025-04-01 00:10:00',NULL,'FORBIDDEN'),
      ('other','unrelated','u','failed','2025-04-01 00:00:00',NULL,'FORBIDDEN'),
      ('missing',NULL,'u2','completed','2025-04-01 00:00:00',NULL,'FORBIDDEN');
    UPDATE messages SET from_handle='terminal';
    INSERT INTO message_dispatch_provenance VALUES('m','d');
  `));
  const graph=buildGraph([],[],data);
  assert.equal(data.requests[0].src,'w');
  assert.equal(graph.nodes.filter(n=>n.worker).length,2);
  assert.equal(graph.nodes.find(n=>n.id==='w').state,'done');
  assert.equal(graph.nodes.find(n=>n.id==='w2').state,'unknown');
  assert.equal(graph.edges.filter(e=>e.history[0].kind==='dispatch').length,2);
});
test('real SQLite: explicit newest request and item limits are reported',()=>{
  const data=fixture((db,items)=>{
    db.exec(`WITH RECURSIVE t(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM t WHERE i<1000)
      INSERT INTO bot_requests SELECT i,'status','a','b','2025-04-06 00:00:00','{}' FROM t`);
    items.exec(`WITH RECURSIVE t(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM t WHERE i<2000)
      INSERT INTO items SELECT i,'a','a1',i,'item','planned',1743820200001,NULL,NULL FROM t`);
  });
  assert.equal(data.requests.length,1000);
  assert.equal(data.items.length,2000);
  assert.equal(data.warnings.length,2);
  assert.equal(data.requests.some(r=>r.id==='m'),false);
});
test('real SQLite: read-only mode creates no missing databases',()=>{
  const root=mkdtempSync(join(tmpdir(),'doing-graph-empty-'));
  try {
    assert.equal(readRecords(DatabaseSync,root).warnings.length,2);
    assert.deepEqual(readdirSync(root),[]);
  } finally {rmSync(root,{recursive:true,force:true});}
});


test('legacy dispatch table without timestamps still shows valid assignments',()=>{
  const data=fixture(db=>db.exec(`
    DROP TABLE dispatch_contexts;
    CREATE TABLE dispatch_contexts(id TEXT,creator_orca_session_id TEXT,assignee_orca_session_id TEXT,status TEXT);
    INSERT INTO dispatch_contexts VALUES('d','a1','w','completed');
  `));
  assert.equal(data.workers.length,1);
  assert.equal(data.requests.length,1);
  assert.deepEqual(data.warnings,[]);
});
