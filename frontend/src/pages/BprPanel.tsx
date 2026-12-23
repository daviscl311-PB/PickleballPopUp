import {performance,carryWinners} from './bpr'
import {rate,percent,type Game} from './analytics'
import {useApi} from '../hooks/useApi'

export function SessionBpr({id}:{id:number}){
  const {data,error,refetch}=useApi<{games:Game[]}>('/api/games/analytics')
  if(error)return <button onClick={refetch}>Retry daily rank</button>
  if(!data)return <small>Loading daily rank…</small>
  const date=data.games.find(g=>g.gid===id)?.day
  return date?<BprPanel games={data.games} date={date}/>:null
}
export default function BprPanel({games,date}:{games:Game[];date:string}){
  const history=rate(games.filter(g=>g.day<=date))
  const rows=performance([...history].map(([name,xs])=>({name,xs:xs.filter(x=>x.g.day===date)})))
  if(!rows.length)return null
  const winners=carryWinners(rows)
  const multiple=new Set(games.filter(g=>g.day===date).map(g=>g.gid)).size>1
  const grid={display:'grid',gridTemplateColumns:'2rem minmax(0,1fr) 3.6rem 3.5rem',alignItems:'center',padding:'10px 6px',gap:4}
  return <section aria-label="Daily BPR" style={{fontSize:14,fontVariantNumeric:'tabular-nums',lineHeight:1.5,overflowWrap:'anywhere'}}>
    <h2 className="report-heading">Daily rank · BARn Performance Rating</h2>
    <p>All completed doubles games on {date}. Tap a player for the breakdown.</p>
    <div style={{...grid,background:'var(--green-light)',color:'var(--green-dark)',fontWeight:700}}>
      <span>#</span><span>Player</span><span>W–L</span><span style={{textAlign:'right'}}>BPR</span>
    </div>
    {rows.map(r=><details key={r.name} style={{borderBottom:'1px solid var(--line)'}}>
      <summary style={{...grid,cursor:'pointer',minHeight:44}}>
        <b>{r.rank}</b><b>› {r.name}</b><span>{r.wins}–{r.games.length-r.wins}</span>
        <strong style={{textAlign:'right',color:'var(--green-dark)'}}>{r.score.toFixed(1)}</strong>
      </summary>
      <div style={{padding:'4px 8px 12px',fontSize:13}}>
        <b>Win quality {(50*r.quality).toFixed(2)} + partner adjustment {(30*r.adjusted).toFixed(2)} + wins {(20*r.win).toFixed(2)}</b>
        <p>Average strength · Opponents {percent(100*r.opp)} · Partners {percent(100*r.mate)}</p>
        <p>Won {percent(100*r.win)} · Expected {percent(100*r.expected)} · {r.carry>0?'+':''}{r.carry} pts</p>
        {r.games.map(({x,mate,opp,expected},i)=><div key={i} style={{padding:'6px 0',borderTop:'1px solid var(--line)'}}>
          <b>{multiple&&'Session '+x.g.gid+' · '}Game {x.g.n} · {x.win?'W':'L'} {x.pf}–{x.pa}</b> with {x.mate} vs. {x.against.join(' & ')}
          <div>Partner {percent(100*mate)} · Opponents {percent(100*opp)} · Expected {percent(100*expected)}</div>
        </div>)}
      </div>
    </details>)}
    <article style={{marginTop:12,padding:14,background:'var(--green-light)',color:'var(--green-dark)',borderRadius:10}}>
      <b>The Carry</b> - Biggest win rate gain over an average player with the same partners and opponents. Minimum 3 games.
      {winners.length===0&&<p>No qualifying gain yet.</p>}
      {winners.map(r=><p key={r.name}><strong>{r.name} · +{r.carry} percentage points</strong><br/>{percent(100*r.win)} won vs. {percent(100*r.expected)} expected</p>)}
    </article>
    <details><summary style={{cursor:'pointer',padding:'14px 0',fontWeight:600}}>How BPR works</summary>
      <p>Strength blends 70% pre-day Elo win probability against a 1500 player and 30% win rate that day, leaving out the current game and adding one win and one loss. New players start at 1500.</p>
      <p>Win quality (50%) averages both opponents’ strength on wins and zero on losses across all games. Partner adjustment (30%) starts at 50 and adds half the gap between actual and expected win percentages. Win rate supplies the final 20%.</p>
      <p>Expected wins compare the odds of an average player and your partner with the opposing pair, using each team’s mean strength. Stronger partners raise the expectation. Ties share rank at one decimal. Short sessions are less reliable.</p>
    </details>
  </section>
}
