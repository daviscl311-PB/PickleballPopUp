const test=require('node:test'),assert=require('node:assert/strict');
const {pregame,attach,summarize,outcome}=require('./projections');
const feed=(gid,a,b)=>({gid,a,b,leftside:['A','B'],rightside:['C','D']});
const real=(sgid,gid,s1,s2,projection=null,counted=true)=>({sgid,gid,s1,s2,team1:['A','B'],team2:['C','D'],projection,counted});
test('session odds freeze before the entire session; no future leakage',()=>{
 const history=[feed(1,11,0),feed(2,0,11),feed(2,0,11),feed(3,11,0)];
 const rows=attach([real(1,1,11,0),real(2,2,0,11),real(3,2,0,11)],history);
 assert.equal(rows[0].projection.win,50);
 assert.equal(rows[1].projection.win,53);
 assert.equal(rows[1].projection.win,rows[2].projection.win);
 assert.equal(outcome(rows[1]),'upset');
 assert.equal(rows[1].projection.source,'estimated');
});
test('saved odds persist when earlier history changes; team correction invalidates original snapshot',()=>{
 const snapshot=pregame([feed(1,11,0)],['A','B'],['C','D']);
 const g=real(2,2,0,11,snapshot);
 assert.equal(attach([g],[feed(1,0,11),feed(2,0,11)])[0].projection.win,53);
 assert.equal(attach([{...g,team2:['C','E']}],[feed(1,0,11),feed(2,0,11)])[0].projection.source,'estimated');
});
test('counted only, even excluded from directional accuracy, ties share upset award, expected wins sum',()=>{
 const p=win=>({win,source:'saved',limited:false});
 const rows=[real(1,1,11,4,p(60)),real(2,1,2,11,p(65)),real(3,1,3,11,p(50)),real(4,1,2,11,p(99),false),real(5,1,4,11,null)];
 const s=summarize(rows);
 assert.deepEqual([s.met,s.upset,s.even,s.saved,s.unavailable],[1,1,1,3,1]);
 assert.deepEqual(s.award,{count:1,players:['C','D']});
 assert.equal(s.biggest[0].odds,35);
 assert.equal(s.players.find(r=>r.player==='A').expected,1.75);
 assert.equal(s.players.find(r=>r.player==='A').above,-.75);
 assert.equal(s.players.find(r=>r.player==='C').dogW,1);
});
test('invalid doubles do not get projections or awards',()=>{
 assert.equal(pregame([] ,['A'],['B']),null);
 assert.equal(outcome(real(1,1,11,11,{win:60})), 'unavailable');
 assert.equal(summarize([]).award,null);
});
