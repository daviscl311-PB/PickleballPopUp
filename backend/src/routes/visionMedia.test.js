const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const express = require('express');
const db = require('../db');
const media = require('./visionMedia');
const {randomBytes} = require('node:crypto');

async function server(t) {
  const app=express();
  app.use('/api/games',media);
  const api=app.listen(0,'127.0.0.1');
  t.after(()=>api.close());
  await once(api,'listening');
  return (path,opts)=>fetch('http://127.0.0.1:'+api.address().port+'/api/games/vision/'+path,opts);
}

test('video and upload routes reject anonymous, cross-site and unauthorized requests',async t=>{
  const request=await server(t);
  t.mock.method(db,'query',async sql=>{
    assert.match(sql,/FROM Sessions/);
    return {rows:[{uid:4,isadmin:false}]};
  });
  assert.equal((await request('media/session',{method:'POST'})).status,401);
  assert.equal((await request('media/7/replay')).status,401);
  assert.equal((await request('media/7/replay',{method:'HEAD'})).status,401);
  assert.equal((await request('upload/7/replay')).status,401);
  assert.equal((await request('upload/7/replay',{method:'POST',headers:{authorization:'Bearer fixture'}})).status,403);
  assert.equal((await request('media/7/replay',{headers:{'sec-fetch-site':'cross-site'}})).status,403);
});

// Run with the optional PGlite test dependency to exercise real SQL in
// isolated memory. Never uses the app's database or a network connection.
let PGlite;
try { ({PGlite}=require('@electric-sql/pglite')); }catch{}
test('private media persists incomplete chunks, streams ranges and checks current membership and session',
  {skip:!PGlite},async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  const adapt = conn => ({query:async(sql,args)=>{
    if(sql.includes('CREATE TABLE IF NOT EXISTS BarnVisionClips')) return conn.exec(sql);
    const result=await conn.query(sql,args);
    return result;
  }});
  t.mock.method(db,'query',adapt(pg).query);
  t.mock.method(db,'transaction',work=>pg.transaction(tx=>work(adapt(tx))));
  await pg.exec(`
    CREATE TABLE Users(uid int PRIMARY KEY,username text,isadmin bool);
    CREATE TABLE Sessions(uid int,token text,createdat timestamp DEFAULT now());
    CREATE TABLE Games(gid int PRIMARY KEY);
    CREATE TABLE SubGames(sgid int PRIMARY KEY,gid int,status text);
    CREATE TABLE SubGamePlayers(sgid int,uid int);
    INSERT INTO Games VALUES (1),(2);
    INSERT INTO SubGames VALUES (11,1,'completed'),(12,2,'not_started'),(13,2,'uncounted');
    INSERT INTO Users VALUES (1,'first',true),(2,'second',false),(3,'third',false);
    INSERT INTO SubGamePlayers VALUES (11,2),(12,3);
    INSERT INTO Sessions(uid,token) VALUES (1,'a'),(2,'b'),(3,'c')`);
  const request=await server(t);
  const upload='upload/2/replay', read='media/2/replay';
  const auth={authorization:'Bearer a'};
  const access=token=>request('media/session',{method:'POST',headers:{authorization:'Bearer '+token}});
  const player={uid:2,isadmin:false};
  assert.equal(await media.canAccess(player,2),true);
  assert.equal(await media.canAccess(player,4),false);
  assert.equal(await media.isEstablished({uid:3}),false);
  assert.equal((await access('c')).status,403);
  await pg.exec('INSERT INTO SubGamePlayers VALUES(13,3)');
  assert.equal(await media.isEstablished({uid:3}),true);
  const cookie=(await access('b')).headers.get('set-cookie');
  assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);
  assert.match(cookie,/Max-Age=1800/);
  const headers={cookie:cookie.split(';')[0]};
  const state=async()=>await (await request(upload,{headers:auth})).json();
  const n=(await state()).chunkSize;
  assert.equal(n,3145728);
  const content=Buffer.concat([Buffer.from('0000ftyp'),randomBytes(n*2+50)]);
  const id='a'.repeat(64);
  const send=(start,bytes,fileId=id,total=content.length)=>request(upload,{
    method:'POST',headers:{...auth,'X-File-Id':fileId,'Content-Type':'application/octet-stream',
    'Content-Range':'bytes '+start+'-'+(start+bytes.length-1)+'/'+total},body:bytes});
  assert.equal((await send(n,content.subarray(n,2*n))).status,409);
  assert.equal((await send(0,content.subarray(0,n-1))).status,400);
  assert.equal((await send(0,content.subarray(0,n))).status,200);
  assert.deepEqual((await state()).parts,[0]);
  assert.deepEqual(await media.availableMedia(player),[]);
  assert.equal((await request(read,{headers})).status,404);
  assert.equal((await send(0,content.subarray(0,n))).status,200);
  assert.equal((await send(n,content.subarray(n,2*n),'b'.repeat(64))).status,409);
  const inParallel=await Promise.all([
    send(2*n,content.subarray(2*n)),
    send(n,content.subarray(n,2*n)),
    send(n,content.subarray(n,2*n))
  ]);
  for(const response of inParallel)assert.equal(response.status,200);
  assert.deepEqual(await state(),{
    received:content.length,size:content.length,chunkSize:n,parts:[0,1,2],fileId:id,complete:true
  });
  assert.equal((await send(n,Buffer.alloc(n))).status,409);
  assert.deepEqual(await media.availableMedia(player),[{gid:2,asset:'replay',size:content.length}]);
  assert.deepEqual(await media.availableMedia({uid:4}),[]);
  const head=await request(read,{method:'HEAD',headers});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-length'),String(content.length));
  assert.equal(head.headers.get('content-type'),'video/mp4');
  for (const [range,expected] of [['bytes=0-1',content.subarray(0,2)],['bytes=-2',content.subarray(-2)],
      ['bytes='+n+'-',content.subarray(n)],['bytes='+(n-5)+'-'+(n+5),content.subarray(n-5,n+6)]]){
    const r=await request(read,{headers:{...headers,range}});
    assert.equal(r.status,206);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),expected);
  }
  for(const range of ['bytes=-0','bytes=3-2','bytes=0-3,5-8','bytes='+content.length+'-']){
    const r=await request(read,{headers:{...headers,range}});
    assert.equal(r.status,416);
    assert.equal(r.headers.get('content-range'),'bytes */'+content.length);
  }
  const full=await request(read,{headers});
  assert.equal(full.status,200);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()),content);
  const clip='d'.repeat(32);
  const uploadRaw=()=>request('upload/1/'+clip,{method:'POST',headers:{...auth,'X-File-Id':id,
    'Content-Type':'application/octet-stream','Content-Range':'bytes 0-15/16'},body:content.subarray(0,16)});
  assert.equal((await uploadRaw()).status,404);
  await pg.query("INSERT INTO BarnVisionClips(clip,sgid,video_start,status) VALUES($1,11,0,'verified')",[clip]);
  assert.equal((await uploadRaw()).status,200);
  assert.equal((await request('media/1/'+clip,{method:'HEAD',headers})).status,200);
  await pg.exec("DELETE FROM BarnVisionClips");
  assert.equal((await request('media/1/'+clip,{method:'HEAD',headers})).status,404);
  await pg.exec("DELETE FROM SubGamePlayers WHERE uid=2");
  assert.equal((await request(read,{headers})).status,403);
  await pg.exec("DELETE FROM Sessions WHERE uid=2");
  assert.equal((await request(read,{headers})).status,401);
  const admin={cookie:(await access('a')).headers.get('set-cookie').split(';')[0]};
  assert.equal((await request(read,{method:'HEAD',headers:admin})).status,200);
  const original=process.env.BARN_DB_CAPACITY_BYTES;
  try{
    process.env.BARN_DB_CAPACITY_BYTES='3000';
    const blocked=await request('upload/1/replay',{method:'POST',headers:{...auth,'X-File-Id':id,
      'Content-Type':'application/octet-stream','Content-Range':'bytes 0-15/16'},body:content.subarray(0,16)});
    assert.equal(blocked.status,507);
  }finally{
    if(original===undefined)delete process.env.BARN_DB_CAPACITY_BYTES;
    else process.env.BARN_DB_CAPACITY_BYTES=original;
  }
  assert.equal((await request('media/session',{method:'DELETE',headers:admin})).status,204);
  assert.equal((await request(read,{headers:admin})).status,401);
});
