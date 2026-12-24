import {test} from 'node:test'
import assert from 'node:assert/strict'
import {project} from './rotation.ts'
const names='ABCDEF'.split('')
const seats=g=>[...g.team1,...g.team2]
test('six players each sit once in every sliding three games, including after manual starts',()=>{
 const games=[{team1:['B','D'],team2:['A','F']}]
 for(let i=0;i<24;i++){
 const [next]=project(names,games,[],1)
 assert.equal(new Set(seats(next)).size,4)
 games.push(next)
 if(games.length>=3)for(const n of names)assert.equal(games.slice(-3).filter(g=>seats(g).includes(n)).length,2)
 }
})
test('balanced teams separate two players with strong previous results',()=>{
 const gs=Array.from({length:8},()=>({gid:2,day:'test',leftside:['A','B'],rightside:['C','D'],a:9,b:2}))
 const next=project(names.slice(0,4),[],gs,1)[0]
 assert.notEqual(next.team1.includes('A'),next.team1.includes('B'))
})
test('other roster sizes spread starts evenly',()=>{
 for(const n of [4,5,7,8,9,10]){
 const ns='ABCDEFGHIJ'.slice(0,n).split(''),games=[]
 for(let i=0;i<2*n;i++)games.push(project(ns,games,[],1)[0])
 for(const name of ns)assert.equal(games.filter(g=>seats(g).includes(name)).length,8)
 }
})
test('seven down to six keeps every returning sitter even when a starter left',()=>{
 const games=[{team1:['A','G'],team2:['B','C']}]
 const rows=project(names,games,[],1)
 for(const n of 'DEF')assert.ok(seats(rows[0]).includes(n))
 for(const r of rows)assert.ok(!seats(r).includes('G'))
 assert.equal(games.length,1)
})
test('five left: return the sitter and rest the player on the longest run',()=>{
 const games=['ABCF','ABDE','ACDE','ABCD'].map(s=>({team1:[s[0],s[1]],team2:[s[2],s[3]]}))
 assert.deepEqual(project(names.slice(0,5),games,[],1)[0].rest,['A'])
})
test('departures do not erase partnerships; all four rotate partners',()=>{
 const prior=[{team1:['A','B'],team2:['E','F']}]
 const rows=project(names.slice(0,4),prior,[],1)
 assert.ok(![rows[0].team1,rows[0].team2].some(t=>t.includes('A')&&t.includes('B')))
 assert.equal(new Set(rows.slice(0,3).map(r=>[r.team1,r.team2].find(t=>t.includes('A')).find(x=>x!=='A'))).size,3)
})
test('changing rosters from 16 down to four honor the queue and preserve projections',()=>{
 const games=[],players='ABCDEFGHIJKLMNOP'.split('')
 for(let n=16;n>=4;n--){
  const active=players.slice(0,n)
  const rows=project(active,games,[],1)
  for(const row of rows){
   const on=seats(row)
   assert.equal(new Set(on).size,4)
   const wait=p=>games.slice().reverse().findIndex(g=>seats(g).includes(p))<0?games.length:games.slice().reverse().findIndex(g=>seats(g).includes(p))
   for(const a of on)for(const b of row.rest)assert.ok(wait(a)>=wait(b))
   games.push(row)
  }
 }
 assert.deepEqual(project(players.slice(0,3),games,[],1),[])
})

test('side streaks survive rest turns and departures',()=>{
 const games=Array.from({length:3},()=>[
   {team1:['A','B'],team2:['C','D']},
   {team1:['E','F'],team2:['G','H']}
 ]).flat()
 const next=project(names.slice(0,4),games,[],1)[0]
 assert.deepEqual([...next.team1].sort(),['C','D'])
})
test('balanced sides and consistent previews through six-player rotations',()=>{
 const games=[]
 for(let i=0;i<36;i++){
   const [game,preview]=project(names,games,[],1)
   games.push(game)
   assert.deepEqual(project(names,games,[],1)[0],preview)
 }
 for(const n of names){
   const sides=games.map(g=>g.team1.includes(n)?'S':g.team2.includes(n)?'R':'').join('')
   assert.doesNotMatch(sides,/SSSS|RRRR/)
   assert.equal(sides.split('S').length-1,12)
 }
})
