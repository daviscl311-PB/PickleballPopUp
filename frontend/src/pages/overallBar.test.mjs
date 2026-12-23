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
