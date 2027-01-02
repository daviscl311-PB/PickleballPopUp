const {test} = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {once} = require('node:events');
const db = require('../db');
const games = require('./games');

test('archive requires a login, scopes the query to that account and preserves the full game order', async t => {
  const event = {gid: 26, day: '2027-01-11', event_status: 'completed', location: 'Court'};
  const clips = [{clip: 'one', video_start: 1800000000000}, {clip: 'two', video_start: 1800000001000}];
  const markers = [{kind: 'Body Bag', player: 'Barry', video: 0}];
  const confirmed = '2027-01-11T17:00:00Z';
  const queries = [];
  t.mock.method(db, 'query', async (sql, params) => {
    if (sql.includes('FROM Sessions')) return {rows: params[0] === 'fixture' ? [{uid: 7, username: 'P7'}] : []};
    if (/^(CREATE|ALTER) TABLE/.test(sql)) return {rows: []};
    queries.push({sql, params});
    return {rows: [
      {...event, sgid: 30, team1: ['Tom'], team2: ['Barry'], scoreOnly: true, clips: null, markers: null},
      {...event, sgid: 31, team1: ['Cliff'], team2: ['Barry'], scoreOnly: false, clips, markers, confirmed},
      {...event, gid: 25, sgid: 29, team1: null, team2: null, markers, clips: null},
      {...event, gid: 22, day: '2026-12-31', sgid: null, location: null}
    ]};
  });
  const app = express();
  app.use('/api/games', games);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/games/vision/archive?username=ignored&uid=99';
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, {headers:{authorization:'Bearer expired'}})).status, 401);
  assert.equal(queries.length, 0);
  const res = await fetch(url, {headers:{authorization:'Bearer fixture'}});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const {events} = await res.json();
  assert.equal(queries.length, 1);
  assert.equal(queries[0].params[2], 7);
  assert.doesNotMatch(queries[0].sql, /\b(DELETE|UPDATE|INSERT|PracticeCourts|token_hash|author)\b/i);
  assert.deepEqual(events.map(e => [e.id, e.games.map(g => g.number)]), [[26,[1,2]], [25,[1]], [22,[]]]);
  assert.equal(events[2].day, '2026-12-31');
  assert.equal(events[2].place, '');
  const [score, replay] = events[0].games;
  assert.equal(score.scoreOnly, true);
  assert.deepEqual([score.clips, score.markers, score.opening], [[], [], null]);
  assert.deepEqual(replay.opening, {confirmedAt: confirmed});
  assert.deepEqual(replay.clips, clips);
  assert.deepEqual(replay.markers, markers);
  assert.deepEqual(events[1].games[0].team1, []);
});

test('replay indexes are account scoped, validated against the scorebook and stripped to point metadata', async t=>{
  const cache = new Map();
  t.mock.method(db,'query',async (sql,params)=>{
    if (sql.includes('FROM Sessions')) return {rows:[{uid:params[0]==='A'?1:2,username:'user'}]};
    if (/^(CREATE|ALTER) TABLE/.test(sql)) return {rows:[]};
    if (sql.startsWith('INSERT INTO BarnReplayIndex')) {
      const [uid,gid,day,json] = params;
      assert.deepEqual([gid,day],[22,'2026-12-31']);
      cache.set(uid,JSON.parse(json));
      return {rows:[]};
    }
    assert.match(sql,/idx\.uid=\$3/);
    return {rows:[{gid:22,day:'2026-12-31',sgid:120,team1:['A'],team2:['B'],cached:cache.get(params[2])}]};
  });
  const app = express();
  app.use(express.json());
  app.use('/api/games',games);
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const url = 'http://127.0.0.1:'+server.address().port+'/api/games/vision/archive';
  const point = {index:0,sgid:120,game:1,rally:1,shots:null,seconds:5,startMs:-100,endMs:4900,
    labels:[{kind:'Body Bag',player:'A'}]};
  const post = (change={},auth='A')=>fetch(url,{
    method:'POST',headers:{'Content-Type':'application/json',authorization:auth},
    body:JSON.stringify({uid:2,catalog:{event:22,day:'2026-12-31',points:[point],...change}})
  });
  assert.equal((await post({},'')).status,401);
  for (const bad of [{event:23},{day:'2027-01-01'},{points:[]},{points:[point,point]},
    ...[{sgid:121},{game:2},{shots:-1},{startMs:Date.now()},{endMs:-100},{seconds:'3'},
      {labels:[{kind:'Body Bag',player:'Z'}]},{labels:[{kind:'Unknown',player:'A'}]}].map(p=>({points:[{...point,...p}]}))]){
    assert.equal((await post(bad)).status,400);
  }
  assert.equal(cache.size,0);
  assert.equal((await post({points:[{...point,note:'omit',video:'omit',saved:true}]})).status,200);
  assert.deepEqual(cache.get(1),[point]);
  const read = async authorization => (await (await fetch(url,{headers:{authorization}})).json()).catalogs;
  assert.deepEqual(await read('B'),[]);
  assert.deepEqual(await read('A'),[{event:22,day:'2026-12-31',games:[],points:[{...point,note:'',saved:false}]}]);
});
