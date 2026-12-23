import test from 'node:test'
import assert from 'node:assert/strict'
import {performance,carryWinners} from './bpr.ts'
import {rate} from './analytics.ts'
const g={gid:1,n:1,day:'2026-12-22',a:9,b:4,leftside:['A','B'],rightside:['C','D']}
function rank(games){
 return performance([...rate(games)].map(([name,xs])=>({name,xs:xs.filter(x=>x.g.day===g.day)})))
}
test('neutral start excludes the current result, ties and minimum games',()=>{
 const rows=rank([g])
 assert.deepEqual(rows.map(r=>r.rank),[1,1,3,3])
 assert.equal(rows[0].score,67.5)
 assert.equal(rows[0].expected,.5)
 assert.equal(carryWinners(rows).length,0)
 assert.deepEqual(carryWinners(rank([g,g,g])).map(r=>r.name),['A','B'])
})
test('stronger partner means less credit, tougher opposition means more',()=>{
 const earlier={...g,day:'2026-12-21',leftside:['B','E'],rightside:['F','G']}
 const rows=rank([earlier,g])
 assert.ok(rows.find(r=>r.name==='A').score<rows.find(r=>r.name==='B').score)
 assert.ok(rank([{...earlier,leftside:['C','E']},g])[0].score>67.5)
 assert.deepEqual(rank([g,{...earlier,gid:2,day:'2026-12-23'}]),rank([g]))
})
test('day opening ratings stay fixed while same-day results exclude the game scored',()=>{
 const rows=rank([g,{...g,n:2,a:0}])
 assert.equal(rows[0].games[0].mate,.7*.5+.3/3)
 assert.equal(rows[0].games[1].mate,.7*.5+.3*2/3)
 assert.equal(carryWinners(rows,1).length,0)
})
