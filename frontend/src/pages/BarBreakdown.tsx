import type {dayBar} from './overallBar'
import {barExplanation} from './overallBar'
type Day=ReturnType<typeof dayBar>['qualified'][number]
const signedBar=(v:number)=>(v>0?'+':'')+v.toFixed(1)
export function BarBreakdown({day}:{day:Day}){
  return <div style={{fontSize:14,lineHeight:1.55,overflowWrap:'anywhere'}}>
    <p>{barExplanation}</p>
    <p>Start at 50. Add the average of the game adjustments below, then limit the result to 0–100. Each point above the expected margin adds 4. A win adds 40 times the expected chance of losing. A loss subtracts 40 times the expected chance of winning.</p>
    {day.breakdown.map(({g,mate,opponents,won,margin,expected,delta,expectedWin,points},i)=>
      <div key={i} style={{borderTop:'1px solid var(--line)',padding:'12px 0'}}>
        <strong>{day.breakdown.some(b=>b.g.gid!==g.gid)?'Session '+g.gid+' · ':''}Game {g.n} · {won?'W':'L'} {margin===g.a-g.b?g.a:g.b}–{margin===g.a-g.b?g.b:g.a}</strong>
        <div>With {mate} vs. {opponents.join(' & ')}</div>
        <div>Expected margin {signedBar(expected)} · Actual {signedBar(margin)}</div>
        <div>Vs. expectation {signedBar(delta)} · Expected win {(100*expectedWin).toFixed(0)}%</div>
        <b>Game adjustment {signedBar(points)} · Daily contribution {signedBar(points/day.games.length)}</b>
      </div>)}
    <small>Displayed numbers are rounded. A matchup estimate can be less reliable when players rarely switch partners.</small>
  </div>
}
