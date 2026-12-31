const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {lineupHistoryScope}=require('./lineupHistory');

test('future lineups incorporate results only when the session is finalized; live rotation baseline excludes later closures',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE games(gid integer primary key,status text,gametime text,startedat text,endedat text);
    INSERT INTO games VALUES(1,'completed','2026-12-29','2026-12-29 11:00','2026-12-29 13:00'),
    (2,'in_progress','2026-12-30','2026-12-30 11:00',NULL),
    (3,'scheduled','2026-12-31',NULL,NULL),
    (4,'in_progress','2026-12-30','2026-12-30 11:30',NULL),
    (5,'completed','2026-12-28',NULL,NULL);
    CREATE TABLE subgames(gid integer,status text);
    INSERT INTO subgames VALUES(1,'completed'),(2,'completed'),(2,'uncounted'),(4,'completed'),(5,'completed');`);
  function eligible(target){
    const {join,filter,params}=lineupHistoryScope(target);
    const sql=`SELECT g.gid FROM subgames sg JOIN games g ON sg.gid=g.gid ${join} WHERE sg.status='completed' ${filter} ORDER BY g.gid`;
    const stmt=db.prepare(sql);
    return (params.length?stmt.all({'$2':params[0]}):stmt.all()).map(r=>r.gid);
  }
  assert.deepEqual(eligible(undefined),[1,2,4,5]);
  assert.deepEqual(eligible(3),[1,5]);
  assert.deepEqual(eligible(4),[1,5]);
  const {project}=await import('../../../frontend/src/pages/rotation.ts');
  const old=Array.from({length:8},()=>({gid:1,day:'2026-12-29',leftside:['A','B'],rightside:['C','D'],a:11,b:2}));
  const today=Array.from({length:16},()=>({gid:2,day:'2026-12-30',leftside:['A','C'],rightside:['B','D'],a:11,b:0}));
  const preview=()=>project(['A','B','C','D'],[],[...old,...today].filter(g=>eligible(3).includes(g.gid)),3);
  const before=preview();
  db.exec("UPDATE games SET status='completed',endedat='2026-12-30 13:00' WHERE gid=2");
  assert.deepEqual(eligible(3),[1,2,5]);
  assert.deepEqual(eligible(4),[1,5]);
  assert.deepEqual(eligible(null),[1,2,5]);
  const after=preview();
  assert.notDeepEqual(before,after);
  db.close();
});
