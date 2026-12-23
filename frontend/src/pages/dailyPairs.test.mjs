import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dailyPairs} from './dailyPairs.ts'
const scores='DB NH 3 9,CN SD 2 9,HB SC 8 9,HD NB 9 8,CD NS 9 8,CB HS 1 9,DB HN 4 9,CN DS 9 3,SB CD 6 9,BN CS 2 9,CD SN 2 11,SN CD 8 11'.split(',').map((s,i)=>{
 const [l,r,a,b]=s.split(' ')
 return {team1:[...l],team2:[...r],s1:+a,s2:+b,n:i+1}
})
test('rotating teams count opponents once and preserve both sides of each record',()=>{
 const {sections:s,count}=dailyPairs(scores,'C')
 assert.equal(count,9)
 assert.deepEqual(s[0].rows.map(p=>[p.b,p.games.length,p.wins]),[['S',7,4]])
 assert.deepEqual(s[2].rows.map(p=>[p.b,p.games.length,p.wins]),[['D',4,3]])
})
test('ties, shutouts, invalid and winless results',()=>{
 const g={...scores[0],s1:0}
 const d=dailyPairs([g,{...g,s2:0},{...g,team1:['B','B']},{...g,s2:null}])
 assert.equal(d.count,1)
 assert.deepEqual(d.sections.map(s=>s.rows.length),[4,4,2,1])
 assert.equal(dailyPairs([g],'B').sections[1].rows.length,0)
})
test('daily leaders include both directions of a split series',()=>{
 const s=dailyPairs(scores).sections
 assert.deepEqual(s[0].rows.map(p=>[p.a,p.b,p.games.length]),[['D','N',8]])
 assert.deepEqual(s[1].rows.map(p=>p.a+p.b),['CS','DN','HB','ND'])
 assert.deepEqual(s[3].rows.map(p=>[p.a,p.b,p.wins]),[['C','D',3]])
})
test('complete matchup records include nonleaders and reverse opponent results',()=>{
 const all=dailyPairs(scores)
 const total=kind=>all.records.reduce((sum,r)=>sum+(r[kind]?.games.length||0),0)
 assert.equal(total('together'),24)
 assert.equal(total('against'),48)
 const cliff=dailyPairs(scores,'C').records
 assert.equal(cliff.length,5)
 for(const row of cliff){
   const reverse=dailyPairs(scores,row.b).records.find(r=>r.b==='C')
   assert.equal(row.together?.wins,reverse.together?.wins)
   assert.equal(row.against.wins+reverse.against.wins,row.against.games.length)
 }
})

import {dailyRank} from './dailyPairs.ts'
test('daily rank credits both opponents and divides by all games played',()=>{
 const rows=dailyRank(scores)
 assert.deepEqual(rows.map(r=>[r.name,r.score]),[['C',31.7],['H',29],['S',27.3],['D',26.4],['N',21.9],['B',0]])
 assert.equal(rows[1].wins[0].quality,36.25)
 assert.deepEqual(dailyRank([...scores].reverse()).map(r=>r.score),rows.map(r=>r.score))
})
test('single game has neutral strength and shared ranks, ignoring bad results',()=>{
 const g=scores[0]
 assert.deepEqual(dailyRank([g,{...g,s1:9},{...g,team1:null}]).map(r=>[r.rank,r.score]),[[1,50],[1,50],[3,0],[3,0]])
 assert.deepEqual(dailyRank([]),[])
})

import {dayBar} from './overallBar.ts'
test('12/22 daily strength and opponent credit use the 30/60/10 formula',()=>{
 const date='2026-12-22'
 const rs=dayBar(scores.map(g=>({a:g.s1,b:g.s2,leftside:g.team1,rightside:g.team2,day:date,n:g.n,gid:18})),date).qualified
 const h=rs.find(r=>r.name==='H')
 assert.ok(Math.abs(h.self-(30+100+90+80+100*44/69)/5)<1e-8)
 const s=n=>rs.find(r=>r.name===n).self
 assert.ok(Math.abs(h.opp-(4*s('B')+2*s('D')+s('C')+s('N'))/10)<1e-8)
 assert.ok(Math.abs(h.partner-(100-(2*s('N')+s('B')+s('D')+s('S'))/5))<1e-8)
 assert.equal(h.raw,.3*h.self+.6*h.opp+.1*h.partner)
 console.log(rs.map(r=>[r.name,r.score]))
})
