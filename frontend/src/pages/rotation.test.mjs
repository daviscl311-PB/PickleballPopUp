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
