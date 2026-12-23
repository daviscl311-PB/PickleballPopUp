import {test} from 'node:test'
import assert from 'node:assert/strict'
import {overallBar} from './overallBar.ts'
const games=Array.from({length:20},(_,i)=>({gid:i,n:1,day:i<10?'2026-12-21':'2026-12-22',a:9,b:3,leftside:['A','B'],rightside:['C',i?'D':'E']}))
test('20 games within the date window, including ties, no rank gaps from excluded players',()=>{
 const rows=overallBar(games)
 assert.deepEqual(rows.map(r=>r.name),['A','B','C'])
 assert.deepEqual(rows.map(r=>r.rank),[1,1,3])
 assert.equal(overallBar(games,'2026-12-22').length,0)
 assert.equal(overallBar(games,'','2026-12-21').length,0)
 assert.equal(rows[0].games.length,20)
})

import {dayBar} from './overallBar.ts'
test('unequal days count equally and short days do not count',()=>{
 const day=(date,n,a,b)=>Array.from({length:n},(_,i)=>({...games[1],day:date,n:i+1,a,b}))
 const first=day('2026-12-01',3,9,2),second=day('2026-12-02',10,2,9)
 const all=[...first,...second,...day('2026-12-03',2,9,0)]
 const a=overallBar(all,'','',0).find(r=>r.name==='A')
 assert.equal(a.days.length,2)
 assert.equal(a.games.length,13)
 assert.equal(a.score,Math.round((dayBar(first,first[0].day).qualified[0].raw+dayBar(second,second[0].day).qualified.find(x=>x.name==='A').raw)*5)/10)
 assert.deepEqual(dayBar(all,second[0].day),dayBar(second,second[0].day))
 assert.equal(dayBar(all,'2026-12-03').short.length,4)
 assert.equal(overallBar(all,'','',14).length,0)
})
