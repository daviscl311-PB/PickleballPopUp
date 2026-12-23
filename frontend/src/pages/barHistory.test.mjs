import {test} from 'node:test'
import assert from 'node:assert/strict'
import {barHistory} from './barHistory.ts'
import {dayBar} from './overallBar.ts'
const day='2026-12-22'
const games=Array.from({length:4},(_,i)=>({gid:1,day,n:i+1,leftside:['A',i===3?'E':'B'],rightside:['C','D'],a:i===0?2:9,b:4}))
test('partner and opponent BAR use the same date, exclude short days and count appearances',()=>{
 const data=barHistory(games,'',day,'A')
 const rating=n=>dayBar(games,day).qualified.find(r=>r.name===n).raw
 assert.equal(data.days[0].partners.length,3)
 assert.equal(data.days[0].opponents.length,8)
 assert.equal(data.days[0].beaten.length,6)
 assert.ok(Math.abs(data.partner-rating('B'))<1e-8)
 assert.ok(Math.abs(data.opponent-(rating('C')+rating('D'))/2)<1e-8)
 assert.equal(barHistory(games,'',day,'E'),null)
})
test('respects dates, daily weighting and no wins',()=>{
 const more=games.slice(0,3).map(g=>({...g,day:'2026-12-21',a:0}))
 const history=barHistory([...games,...more],'','','A')
 assert.equal(history.days[0].date,'2026-12-21')
 assert.equal(history.days.length,2)
 assert.equal(barHistory([...games,...more],'','2026-12-21','A').beaten,null)
 assert.deepEqual(barHistory([...games,...more],day,day,'A'),barHistory(games,'','','A'))
})
