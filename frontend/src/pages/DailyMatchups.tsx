import {useState} from 'react'
import {dailyRank,dailyPairs,type Score} from './dailyPairs'
import {useApi} from '../hooks/useApi'
import type {Game} from './analytics'

export function DaySummary({date}:{date:string}){
  const {data,error,refetch}=useApi<{games:Game[]}>('/api/games/analytics')
  if(error)return <button className="btn btn-secondary" onClick={refetch}>Retry daily matchups</button>
  if(!data)return <small>Loading matchups…</small>
  const games=data.games.filter(g=>g.day===date).map(g=>({team1:g.leftside,team2:g.rightside,s1:g.a,s2:g.b,n:g.n,session:g.gid}))
  return <DailyMatchups key={date} games={games}/>
}

export default function DailyMatchups({games}:{games:Score[]}){
  const [selected,select]=useState('')
  const all=dailyPairs(games)
  const player=all.names.includes(selected)?selected:''
  const {count,sections,records}=player?dailyPairs(games,player):all
  if(!all.count)return <p>No completed doubles games with four distinct players and a deciding score.</p>
  const multiple=new Set(games.map(g=>g.session)).size>1
  return <>
  <Rankings games={games} multiple={multiple}/>
  <section aria-label="Daily matchups" style={{minWidth:0,overflowWrap:'anywhere'}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap',margin:'18px 0 8px'}}>
      <h2 className="report-heading" style={{margin:0}}>Daily matchups</h2>
      <select aria-label="Matchup player" className="settings-input no-print" style={{width:'auto',maxWidth:'100%',minHeight:44,fontSize:16}} value={player} onChange={e=>select(e.target.value)}>
        <option value="">All players</option>
        {all.names.map(n=><option key={n}>{n}</option>)}
      </select>
    </div>
    <small>{player&&player+' · '}{count} doubles {count===1?'game':'games'} · Tap a matchup for scores. Records are for the first player or the pair.
      {all.count<games.length&&' Excluded '+(games.length-all.count)+' incomplete, tied or invalid results.'}</small>
    <div key={'records-'+player} style={{marginTop:14,fontSize:14}}>
      <div style={{display:'grid',gridTemplateColumns:'1.2fr 1fr 1fr',padding:'10px 4px',background:'var(--green-light)',color:'var(--green-dark)',alignItems:'center',textAlign:'center'}}>
        <b style={{textAlign:'left'}}>{player||'Players'}</b>
        <b>Together<br/><small>Games · W–L</small></b>
        <b>Against<br/><small>Games · W–L</small></b>
      </div>
      {records.map(({a,b,together,against})=><details key={JSON.stringify([a,b])} style={{borderBottom:'1px solid var(--line)'}}>
        <summary style={{cursor:'pointer',display:'grid',alignItems:'center',gridTemplateColumns:'1.2fr 1fr 1fr',padding:'10px 4px',minHeight:46}}>
          <b>› {player?b:a+' / '+b}</b>
          {[together,against].map((r,i)=><span key={i} style={{textAlign:'center'}}>
            {r?<><b>{r.games.length}</b> · {r.wins}–{r.games.length-r.wins}</>:'0 · —'}
          </span>)}
        </summary>
        {[together,against].map((r,i)=>r&&<div key={i} style={{padding:'4px 8px 10px',fontSize:13,lineHeight:1.7}}>
          <strong>{a}{i?' vs. ':' & '}{b}</strong>
          {r.games.map((g,j)=><div key={j}>{multiple&&'Session '+g.session+' · '}Game {g.n} · {g.team1?.join(' & ')} <b>{g.s1}–{g.s2}</b> {g.team2?.join(' & ')}</div>)}
        </div>)}
      </details>)}
    </div>
    <div key={player} style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,310px),1fr))',gap:12,marginTop:12}}>
      {sections.map(s=><article key={s.label} style={{border:'1px solid var(--line)',borderRadius:12,padding:12,breakInside:'avoid'}}>
        <strong style={{fontSize:15}}>{s.label}</strong>
        {s.rows.length>1&&<small> · {s.rows.length}-way tie</small>}
        {!s.rows.length&&<p>No wins yet</p>}
        {s.rows.map(p=>{
          const n=p.games.length,k=s.wins?p.wins:n
          return <details key={JSON.stringify([p.a,p.b])} style={{borderTop:'1px solid var(--line)',marginTop:6}}>
            <summary style={{cursor:'pointer',padding:'12px 0',fontSize:14,lineHeight:1.5}}>
              <b>{p.a}{s.team?' & ':' vs. '}{p.b}</b>
              <span style={{display:'block',paddingLeft:16,color:'var(--green-dark)'}}>{k} {s.wins?'win':'game'}{k===1?'':'s'} · {p.wins}–{n-p.wins}</span>
            </summary>
            {p.games.map((g,i)=><div key={i} style={{fontSize:13,lineHeight:1.6,paddingBottom:6}}>
              {multiple&&'Session '+g.session+' · '}Game {g.n} · {g.team1?.join(' & ')} <b>{g.s1}–{g.s2}</b> {g.team2?.join(' & ')}
            </div>)}
          </details>
        })}
      </article>)}
    </div>
  </section></>
}

function Rankings({games,multiple}:{games:Score[];multiple:boolean}){
  const rows=dailyRank(games)
  const grid={display:'grid',gridTemplateColumns:'2.2rem minmax(0,1fr) 3.6rem 4rem',alignItems:'center',padding:'10px 6px',gap:4}
  return <section aria-label="Daily rank" style={{fontSize:14,marginTop:20,fontVariantNumeric:'tabular-nums'}}>
    <h2 className="report-heading">Daily rank · Quality of wins</h2>
    <p style={{lineHeight:1.5,marginBottom:10}}>Beating opponents who won more of their other games earns more points. Tap a player to see each win.</p>
    <div style={{...grid,background:'var(--green-light)',color:'var(--green-dark)',fontWeight:700}}>
      <span>#</span><span>Player</span><span>W–L</span><span style={{textAlign:'right'}}>Score</span>
    </div>
    {rows.map(r=><details key={r.name} style={{borderBottom:'1px solid var(--line)'}}>
      <summary style={{...grid,cursor:'pointer',minHeight:44,overflowWrap:'anywhere'}}>
        <b>{r.rank}</b><b>› {r.name}</b><span>{r.wins.length}–{r.played-r.wins.length}</span>
        <strong style={{textAlign:'right',color:'var(--green-dark)'}}>{r.score.toFixed(1)}</strong>
      </summary>
      <div style={{padding:'4px 8px 12px',fontSize:13,lineHeight:1.7}}>
        {r.wins.map(({game:g,opponents,quality},i)=><div key={i}>
          {multiple&&'Session '+g.session+' · '}Game {g.n} · Beat {opponents.join(' & ')} · <b>{quality.toFixed(1)} pts</b>
        </div>)}
        <strong>{r.wins.reduce((sum,w)=>sum+w.quality,0).toFixed(1)} points ÷ {r.played} games = {r.score.toFixed(1)}</strong>
      </div>
    </details>)}
    <details><summary style={{cursor:'pointer',padding:'14px 0',fontWeight:600}}>How daily rank works</summary>
      <p style={{lineHeight:1.55}}>For each win, we leave that game out of both opponents’ records and add one win and one loss to each to soften small samples. The average of their two win percentages is the points earned. Losses earn zero. We divide total points by all games played and share ranks tied to one decimal place.</p>
      <p style={{lineHeight:1.55,marginTop:8}}>Only completed doubles games shown in this report count. Rankings update as results change. A short session gives a limited picture of skill.</p>
    </details>
  </section>
}
