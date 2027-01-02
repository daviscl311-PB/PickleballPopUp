const {test} = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {once} = require('node:events');
const db = require('../db');
const games = require('./games');
const {saveMark,visionArchive} = require('./visionArchive');

async function setup(t) {
  const app=express();
  app.use(express.json());
  app.use('/api/games',games);
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/api/games/vision/';
  return (token,body)=>fetch(url+(body?'mark':'archive')+'?uid=999',{
    method:body?'POST':'GET',
    headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:body?JSON.stringify(body):undefined
  });
}

test('archive and personal changes reject anonymous and unestablished accounts before fetching footage',async t=>{
  t.mock.method(db,'query',async (sql,params)=>{
    if(sql.includes('FROM Sessions'))return {rows:params[0]==='valid'?[{uid:4}]:[]};
    assert.equal(params[0],4);
    assert.match(sql,/^SELECT 1 WHERE EXISTS.*SubGamePlayers/s);
    return {rows:[]};
  });
  const request=await setup(t);
  for(const body of [null,{event:22,sgid:1,rally:1,saved:true}]){
    assert.equal((await request('expired',body)).status,401);
    assert.equal((await request('valid',body)).status,403);
  }
});

test('archive preserves ordered games and reads only the signed-in player’s labels',async()=>{
  const common={gid:22,day:'2026-12-31',event_status:'completed',location:'court'};
  const rows=[
    {...common,sgid:1,scoreOnly:true,team1:null,clips:null,markers:null},
    {...common,sgid:2,clips:[{clip:'1'},{clip:'2'}],confirmed:'2026-12-31T17:00:00Z',markers:[{kind:'ATP'}]}
  ];
  const fake={query:async(sql,params)=>{
    if(sql.includes('FROM BarnRallyMarks')){
      assert.deepEqual(params,[14]);
      return {rows:[]};
    }
    assert.doesNotMatch(sql,/\b(GamePlayers|BarnReplayIndex|token_hash|author)\b/i);
    return {rows};
  }};
  const {events,marks}=await visionArchive(fake,{uid:14});
  assert.deepEqual(marks,[]);
  assert.deepEqual(events[0].games.map(g=>g.number),[1,2]);
  const [a,b]=events[0].games;
  assert.deepEqual([a.team1,a.clips,a.markers,a.scoreOnly],[[],[],[],true]);
  assert.deepEqual(b.opening,{confirmedAt:rows[1].confirmed});
  assert.deepEqual(b.clips,rows[1].clips);
  assert.deepEqual(b.markers,rows[1].markers);
});

test('personal marks validate the game and roster, reject invalid inputs and deduplicate labels',async()=>{
  const fake={query:async(sql,params)=>{
    if(sql.startsWith('SELECT u.username'))return {rows:params[0]===22&&params[1]===4?[{username:'Player'}]:[]};
    assert.match(sql,/ON CONFLICT\(uid,sgid,rally\)/);
    assert.equal(params[0],2);
    return {rows:[{sgid:4,rally:1,labels:JSON.parse(params[3]),saved:params[4]}]};
  }};
  const mark={event:22,sgid:4,rally:1,saved:true};
  const post=change=>saveMark(fake,2,{...mark,...change});
  for(const bad of [{event:2},{sgid:3},{rally:0},{rally:1.1},{rally:2001},{saved:1},{saved:undefined},
    {labels:'string'},{labels:[{kind:'Missing'}]},{labels:[null]},{labels:[{kind:'Body Bag',player:'other'}]}]){
    assert.equal(await post(bad),null);
  }
  const labels=[{kind:'Body Bag',player:'Player'},{kind:'Replay',player:''}];
  assert.deepEqual(await post({uid:11,labels:[...labels,{tag:'Body Bag',player:'player'}]}),{...mark,labels});
});

// Optional test-only dependency. No network or real database access.
let PGlite;
try { ({PGlite}=require('@electric-sql/pglite')); }catch{}
test('authenticated archive permits play on another day despite declining the event and isolates personal marks',
  {skip:!PGlite},async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  const {readFileSync}=require('node:fs');
  await pg.exec(readFileSync(require('node:path').join(__dirname,'../../db/schema.sql'),'utf8'));
  t.mock.method(db,'query',async(sql,args)=>{
    if(sql.includes('CREATE TABLE IF NOT EXISTS BarnVisionClips')&&sql.includes('BarnMediaSession'))return pg.exec(sql);
    return pg.query(sql,args);
  });
  await pg.exec(`
    INSERT INTO Users(uid,username,isadmin) VALUES (1,'admin',true),(2,'member',false),(3,'on court',false),(4,'new',false);
    INSERT INTO Games(gid,gametime,status) VALUES(21,'2026-12-30 18:00:00','completed'),(22,'2026-12-31 18:00:00','completed');
    INSERT INTO GamePlayers(gid,uid,status) VALUES(22,2,'declined'),(22,4,'joined');
    INSERT INTO SubGames(sgid,gid,status) VALUES(50,21,'uncounted'),(51,22,'completed');
    INSERT INTO SubGamePlayers(sgid,uid,team) VALUES(50,2,1),(51,3,2);
    INSERT INTO Sessions(uid,token) VALUES(1,'a'),(2,'b'),(3,'c'),(4,'d');
  `);
  const request=await setup(t);
  const first=await request('a');
  assert.equal(first.status,200);
  assert.deepEqual((await first.json()).marks,[]);
  await pg.exec(`
    INSERT INTO BarnVisionClips(clip,sgid,video_start,status) VALUES ('first',51,1000,'verified'),('second',51,1500,'verified');
    INSERT INTO BarnMedia(gid,asset,file_id,bytes,mime,complete)
      VALUES (22,'first','abc',10000,'video/mp4',true),(22,'second','def',20000,'video/mp4',false);
  `);
  const base={event:22,sgid:51,rally:3};
  assert.equal((await request('d')).status,403);
  assert.equal((await request('b',{...base,event:21,saved:true})).status,400);
  const saved=await request('b',{...base,saved:true,uid:3});
  assert.deepEqual(await saved.json(),{...base,saved:true,labels:null});
  const labels=[{kind:'Great Get',player:'on court'}];
  assert.deepEqual(await (await request('b',{...base,labels})).json(),{...base,saved:true,labels});
  const b=await request('b');
  assert.equal(b.headers.get('cache-control'),'private, no-store');
  const data=await b.json();
  assert.deepEqual(data.marks,[{...base,saved:true,labels}]);
  assert.deepEqual(data.assets,[{gid:22,asset:'first',size:10000}]);
  assert.deepEqual(data.events[0].games[0].clips.map(c=>[c.clip,c.available]),[['first',true]]);
  assert.equal('catalogs' in data,false);
  assert.deepEqual((await (await request('c')).json()).marks,[]);
  assert.deepEqual(await (await request('b',{...base,saved:false})).json(),{...base,saved:false,labels});
  assert.deepEqual(await (await request('b',{...base,labels:[]})).json(),{...base,saved:false,labels:[]});
});
