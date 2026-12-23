import {dayBar} from './overallBar'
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
  const carryRows=performance([...history].map(([name,xs])=>({name,xs:xs.filter(x=>x.g.day===date)})))
  if(!carryRows.length)return null
  const {qualified:rows,short}=dayBar(games,date)
  const winners=carryWinners(carryRows)
  const multiple=new Set(games.filter(g=>g.day===date).map(g=>g.gid)).size>1
  const grid={display:'grid',gridTemplateColumns:'2rem minmax(0,1fr) 3.6rem 3.5rem',alignItems:'center',padding:'10px 6px',gap:4}
  return <section aria-label="Daily BAR" style={{fontSize:14,fontVariantNumeric:'tabular-nums',lineHeight:1.5,overflowWrap:'anywhere'}}>
    <h2 className="report-heading">Daily rank · BARn Adjusted Rating</h2>
    <p>{date} · Only today’s results count. Minimum 3 games. Tap a player for the breakdown.</p>
    <div style={{...grid,background:'var(--green-light)',color:'var(--green-dark)',fontWeight:700}}>
      <span>#</span><span>Player</span><span>W–L</span><span style={{textAlign:'right'}}>BAR</span>
    </div>
    {rows.map(r=><details key={r.name} style={{borderBottom:'1px solid var(--line)'}}>
      <summary style={{...grid,cursor:'pointer',minHeight:44}}>
        <b>{r.rank}</b><b>› {r.name}</b><span>{r.wins}–{r.losses}</span>
        <strong style={{textAlign:'right',color:'var(--green-dark)'}}>{r.score.toFixed(1)}</strong>
      </summary>
      <div style={{padding:'4px 8px 12px',fontSize:13}}>
        <b>Self {(r.self*.30).toFixed(2)} + opponents {(r.opp*.60).toFixed(2)} + partner {(r.partner*.10).toFixed(2)}</b>
        <p>Daily strength {r.self.toFixed(1)} · Point differential {r.diff>0?'+':''}{r.diff} · Points won {percent(100*r.pf/(r.pf+r.pa))}</p>
        {r.breakdown.map(({g,won,mate,opponents,credit,mateRating},i)=><div key={i} style={{padding:'6px 0',borderTop:'1px solid var(--line)'}}>
          <b>{multiple&&'Session '+g.gid+' · '}Game {g.n} · {won?'W':'L'}</b> with {mate} vs. {opponents.join(' & ')}
          <div>Partner strength {mateRating.toFixed(1)} · Opponent credit {credit.toFixed(1)}</div>
        </div>)}
      </div>
    </details>)}
    {short.length>0&&<p>Below 3 games · {short.map(r=>r.name+' ('+r.games.length+')').join(', ')}</p>}
    <article style={{marginTop:12,padding:14,background:'var(--green-light)',color:'var(--green-dark)',borderRadius:10}}>
      <b>The Carry</b> - Biggest win rate gain over an average player with the same partners and opponents. Separate award using historical ratings. Minimum 3 games.
      {winners.length===0&&<p>No qualifying gain yet.</p>}
      {winners.map(r=><p key={r.name}><strong>{r.name} · +{r.carry} percentage points</strong><br/>{percent(100*r.win)} won vs. {percent(100*r.expected)} expected</p>)}
    </article>
    <details><summary style={{cursor:'pointer',padding:'14px 0',fontWeight:600}}>How BAR works</summary>
      <p>Daily strength gives equal weight to five measures. Three are ranks for most wins, fewest losses and highest total point differential, scaled from 0 to 100 with ties sharing positions. The other two are win percentage and percentage of points won.</p>
      <p>30% self · Your daily strength.</p>
      <p>60% opponents · Each win earns the average strength of both opponents. Losses earn zero. Divide total credit by all games.</p>
      <p>10% partner · Subtract your average partner strength from 100, counting every game.</p>
      <p>All players contribute to strength calculations. At least three games are required to rank. Ties share rank at one decimal. No prior ratings enter BAR.</p>
    </details>
  </section>
}
