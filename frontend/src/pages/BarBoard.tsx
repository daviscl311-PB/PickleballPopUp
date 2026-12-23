import {useMemo} from 'react'
import {useApi} from '../hooks/useApi'
import {percent,type Game} from './analytics'
import {barExplanation,overallBar} from './overallBar'
import {Download} from 'lucide-react'

export default function BarBoard({from,to,user}:{from:string;to:string;user:string}){
  const {data,loading,error,refetch}=useApi<{games:Game[]}>('/api/games/analytics')
  const rows=useMemo(()=>overallBar(data?.games??[],from,to),[data,from,to])
  if(error)return <button className="btn btn-secondary" onClick={refetch}>Retry BAR leaderboard</button>
  if(loading)return <p role="status">Loading BAR…</p>
  if(!rows.length)return <p>No player has reached 20 qualifying games (3 or more per day) in this period. Try All time.</p>
  const me=rows.find(r=>r.name.toLowerCase()===user.toLowerCase())
  function download(){
    const csv=['Rank,Player,BAR,Wins,Losses,Games,Days,Win %',...rows.map(r=>{
      const name=r.name.replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')
      return [r.rank,'"'+name+'"',r.score.toFixed(1),r.wins,r.games.length-r.wins,r.games.length,r.days.length,percent(r.win*100)].join(',')
    })].join('\r\n')
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
    a.download='BAR-'+(from||'start')+'-'+(to||'today')+'.csv'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  const grid={display:'grid',gridTemplateColumns:'2rem minmax(0,1fr) 3.4rem 3.4rem',alignItems:'center',gap:6,padding:'12px 10px'}
  return <section aria-label="BAR standings" style={{fontVariantNumeric:'tabular-nums'}}>
    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:10,marginBottom:12}}>
      <strong>{me?'Your BAR · '+me.score.toFixed(1)+' · #'+me.rank+' of '+rows.length:rows.length+' qualifying players'}</strong>
      <button className="btn btn-secondary btn-sm" onClick={download}><Download size={14}/>Export CSV</button>
    </div>
    <div className="card">
      <div style={{...grid,fontSize:13,fontWeight:700,background:'var(--green-light)',color:'var(--green-dark)'}}>
        <span>#</span><span>Player · W–L</span><span>Win %</span><span style={{textAlign:'right'}}>Avg BAR</span>
      </div>
      {rows.map(r=><details key={r.name} style={{borderTop:'1px solid var(--line)',background:r===me?'var(--green-light)':'transparent'}}>
        <summary style={{...grid,cursor:'pointer',fontSize:14}}>
          <b>{r.rank}</b>
          <span style={{overflowWrap:'anywhere'}}><b>› {r.name}{r===me?' (you)':''}</b><br/><small>{r.wins}–{r.games.length-r.wins} · {r.games.length} games · {r.days.length} days</small></span>
          <span>{percent(100*r.win)}</span>
          <strong style={{textAlign:'right',fontSize:18,color:'var(--green-dark)'}}>{r.score.toFixed(1)}</strong>
        </summary>
        <div style={{padding:'0 14px 14px',fontSize:14,lineHeight:1.6}}>
          <b>Daily BAR · newest first</b>
          {r.days.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(d=><div key={d.date} style={{display:'flex',justifyContent:'space-between',padding:'6px 0'}}>
            <a href={'/history/'+d.games[0].gid}>{d.date}</a><span>{d.wins}–{d.losses}</span><strong>{d.score.toFixed(1)}</strong>
          </div>)}
        </div>
      </details>)}
    </div>
    <p style={{fontSize:13,lineHeight:1.6,marginTop:14}}>{barExplanation} Average BAR gives each day with at least 3 completed doubles games equal weight. Only games on those days count toward the 20-game minimum. Averages use unrounded daily scores. Tap a player for daily results.</p>
  </section>
}