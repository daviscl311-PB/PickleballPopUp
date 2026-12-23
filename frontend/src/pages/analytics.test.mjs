// node --experimental-strip-types --test src/pages/analytics.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {rate,stats,valid,splits,phases} from './analytics.ts'
const g={gid:1,n:1,day:'2026-12-22',a:9,b:4,leftside:['A','B'],rightside:['C','D']}
test('each game counts once per teammate and once against each opponent',()=>{
  const h=rate([g,{...g,n:2,leftside:['C','A'],rightside:['B','D'],a:5,b:9}])
  const a=h.get('A')
  assert.equal(stats(a).record,'1–1')
  assert.equal(stats(a).margin,0.5)
  assert.deepEqual(splits(a,true).map(p=>p.n),[1,1])
  assert.equal(splits(a,false).find(p=>p.name==='D').n,2)
  assert.equal(a[1].change,true)
  assert.equal(a[1].expected,0.5)
  assert.equal(a[1].before,1512)
  assert.equal(a[1].rating,1500)
})
test('bad lineups, ties and missing scores are ignored',()=>{
  for(const patch of [{a:null},{b:9},{leftside:['A']},{leftside:['A','C']},{rightside:null}])assert.equal(valid({...g,...patch}),false)
})
test('early and late groups do not overlap and reset each session',()=>{
  const h=rate([...Array.from({length:6},(_,i)=>({...g,a:i<3?9:1})),{...g,gid:2}])
  const a=h.get('A')
  assert.equal(phases(a).delta,-100)
  assert.equal(a[6].slot,1)
  assert.equal(a[6].afterLoss,false)
  assert.equal(stats(a).best,3)
  assert.equal(stats(a.slice(0,1)).chem,50/11)
})

import {rankAward} from './analytics.ts'
test('awards rank highest by default, lowest on request, then favor more games',()=>{
  const rows=[{name:'A',n:10,value:60},{name:'B',n:23,value:69.6},{name:'C',n:11,value:69.6}]
  const score=r=>r.value
  assert.equal(rankAward(rows,score)[0].name,'B')
  assert.equal(rankAward(rows,score,true)[0].name,'A')
  assert.equal(rankAward(rows,r=>-r.value,true)[0].name,'B')
})

test('Most Pickled counts only losses at zero for both teammates on either side',()=>{
  const h=rate([g,{...g,n:2,a:0,b:9},{...g,n:3,a:11,b:0},{...g,n:4,a:0,b:11}])
  for(const name of ['A','B'])assert.equal(stats(h.get(name)).pickled,2)
  for(const name of ['C','D'])assert.equal(stats(h.get(name)).pickled,1)
})

import {awardWinners} from './analytics.ts'
test('all tied winners share an award regardless of games played',()=>{
  const rows=[1,1,1,1,0,0].map((value,i)=>({name:String(i),n:20+i,value}))
  const score=r=>r.value
  assert.deepEqual(awardWinners(rows,score).map(r=>r.name),['3','2','1','0'])
  assert.deepEqual(awardWinners(rows,score,true).map(r=>r.name),['5','4'])
  assert.deepEqual(awardWinners([],score),[])
  assert.deepEqual(awardWinners(rows,r=>r.n),[rows[5]])
})
