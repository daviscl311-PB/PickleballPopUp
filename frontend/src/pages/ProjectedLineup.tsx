import {useEffect,useMemo,useState} from 'react'
import {useApi} from '../hooks/useApi'
import {useAuth} from '../context/AuthContext'
import {wasPlayed,type Player,type SubGame} from '../types'
import type {Game} from './analytics'
import {project,rotationPlan,pendingDeferral,type Match,type RotationPlan,type RotationMode} from './rotation'

const available=(p:Player)=>!(p as Player & {away?:boolean}).away
const namesOf=(ps:Player[])=>ps.map(p=>p.username??p.Username??'').filter(Boolean).sort()
export default function ProjectedLineup({players,games,id,live,canRun,reload}:{
  players:Player[];games:SubGame[];id:string;live:boolean;canRun:boolean;reload:()=>void
}){
  const {apiFetch}=useAuth()
  const {data,error,refetch}=useApi<{games:Game[]}>('/api/games/analytics?lineupFor='+encodeURIComponent(id))
  useEffect(()=>{
    if(live)return
    const refresh=()=>{if(!document.hidden)refetch()}
    const timer=window.setInterval(refresh,30000)
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('focus',refresh)
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh)}
  },[live,refetch])
  const [busy,setBusy]=useState(false)
  const [warning,setWarning]=useState('')
  const [confirm,setConfirm]=useState('')
  const [move,setMove]=useState<Match|null>(null)
  const [rest,setRest]=useState('')
  const plan=rotationPlan(players)
  async function savePlan(patch:RotationPlan){
    if(busy)return
    setBusy(true);setWarning('')
    try{
      await apiFetch('/api/games/'+id+'/rotation-plan',{method:'POST',body:JSON.stringify(patch)})
      setMove(null);setConfirm('');reload()
    }catch(e){setWarning(e instanceof Error?e.message:'Could not update lineup.')}
    finally{setBusy(false)}
  }
  const names=namesOf(players.filter(available))
  const away=namesOf(players.filter(p=>!available(p)))
  const [edit,setEdit]=useState<{roster:string[];previous:string[];out:string[]}|null>(null)
  async function reset(){
    if(!edit||busy)return
    setBusy(true);setWarning('')
    try{
      await apiFetch('/api/games/'+id+'/rotation',{method:'POST',body:JSON.stringify({roster:edit.roster,previous:edit.previous,away:edit.out})})
      setEdit(null);reload()
    }catch(e){setWarning(e instanceof Error?e.message:'Could not update rotation.')}
    finally{setBusy(false)}
  }
  const rows=useMemo(()=>project(namesOf(players.filter(available)),games,data?.games??[],Number(id),6,rotationPlan(players)),[players,games,data,id])
  const pending=pendingDeferral(names,games,plan)
  async function start(match:Match){
    if(busy)return
    setBusy(true);setWarning('')
    try{
      const [latest,roster]=await Promise.all([apiFetch<SubGame[]>('/api/games/'+id+'/subgames'),apiFetch<Player[]>('/api/games/'+id+'/players')])
      if(latest.some(g=>g.status==='in_progress')||JSON.stringify(namesOf(roster.filter(available)))!==JSON.stringify(names)||
        JSON.stringify(rotationPlan(roster))!==JSON.stringify(plan)||
        JSON.stringify(latest.filter(wasPlayed))!==JSON.stringify(games)){
        reload();return
      }
      await apiFetch('/api/games/'+id+'/startgame',{method:'POST',body:JSON.stringify({team1:match.team1,team2:match.team2,durationMinutes:15})})
      reload()
    }catch(e){setWarning(e instanceof Error?e.message:'Could not start game. Please refresh.')}
    finally{setBusy(false);setConfirm('')}
  }
  function card(row:typeof rows[number],i:number){
    const key=JSON.stringify([games.length,i,row])
    const override=confirm===key
    if(live&&i===0)return <article key={key} className="gd-ready" aria-label="Suggested matchup">
      <div className="gd-eyebrow">Ready to play · Game {games.length+1}</div>
      <div className="gd-match">
        <div className="gd-team gd-serving"><div>Serving side {data&&<span>· {row.win}%</span>}</div>{row.team1.map(n=><strong key={n}>{n}</strong>)}</div>
        <span className="gd-versus">VS</span>
        <div className="gd-team gd-receiving"><div>Receiving side {data&&<span>· {100-row.win}%</span>}</div>{row.team2.map(n=><strong key={n}>{n}</strong>)}</div>
      </div>
      <div className="gd-rest"><b>Resting this game</b> · {row.rest.join(', ')||'Nobody'}</div>
      {data&&row.limited&&<small>Projected odds · limited history</small>}
      {canRun&&<button type="button" className="btn gd-primary" disabled={busy||!!move||(!data&&!error)} onClick={()=>start(row)}>{busy?'Starting…':'Start suggested game'}</button>}
      {canRun&&!move&&<button type="button" className="btn btn-secondary" disabled={busy||!data} style={{marginTop:8,minHeight:44}} onClick={()=>{setMove(row);setRest('')}}>Move game later</button>}
    </article>
    return <article key={key} style={{background:i?'var(--white)':'var(--green-light)',border:'1px solid var(--line)',borderRadius:12,padding:14,marginTop:10,overflowWrap:'anywhere'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
        <div style={{flex:'1 1 180px'}}>
          <small style={{fontWeight:700,color:'var(--green-dark)'}}>Game {games.length+i+1} · {i?'Later in rotation':'Suggested matchup'}</small>
          <div style={{fontWeight:700,fontSize:17,marginTop:5}}><div><small style={{fontWeight:500}}>Serve first · </small>{row.team1.join(' & ')}{data && <small> · {row.win}%</small>}</div>
            <div><small style={{fontWeight:500}}>Receive first · </small>{row.team2.join(' & ')}{data && <small> · {100-row.win}%</small>}</div></div>
          {data && <small>Estimated win chances{row.limited ? ' · Limited history' : ''}</small>}
          {!!row.rest.length&&<div style={{fontSize:14,marginTop:6}}>Sitting out · {row.rest.join(', ')}</div>}
        </div>
        {live&&canRun&&<button type="button" className={i&&!override?"btn btn-secondary":"btn btn-primary"} style={{minHeight:48,justifyContent:"center",whiteSpace:"normal"}} disabled={busy||!!move||(!data&&!error)}
          onClick={()=>i&&!override?setConfirm(key):start(row)}>{override?'Start now':i?'Start instead':'Start suggested game'}</button>}
      </div>
      {override&&<div style={{marginTop:10}}>Starting this matchup early may interrupt the rotation. The lineup will adjust after you save the score. <button className="btn btn-secondary btn-sm" onClick={()=>setConfirm('')}>Cancel</button></div>}
    </article>
  }
  return <section className={live?"gd-lineup":"card"} style={live?{marginBottom:16}:{padding:16,marginBottom:16}}>
    <div className={live?"gd-lineup-tools":undefined} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}>
      <h2 style={{fontSize:21}}>{live ? "Next game" : "Projected lineup"}</h2>
      {canRun&&!edit&&<button className="btn btn-secondary" disabled={busy} style={{minHeight:44}} onClick={()=>{setWarning('');setConfirm('');setEdit({roster:namesOf(players),previous:away,out:away})}}>Reset lineup</button>}
    </div>
    <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',margin:'8px 0'}}>
      <label htmlFor={'rotation-mode-'+id} style={{fontSize:14,fontWeight:600}}>Lineup style</label>
      <select id={'rotation-mode-'+id} value={plan.mode??'balanced'} disabled={!canRun||busy||!!move} onChange={e=>void savePlan({mode:e.target.value as RotationMode})} style={{minHeight:44,flex:'1 1 180px'}}>
        <option value="balanced">Balanced teams</option><option value="variety">Partner variety</option>
      </select>
    </div>
    {plan.mode==='variety'&&<small>Prioritizes playing with different partners, while keeping rests and serving sides fair.</small>}
    {pending&&<div role="status" style={{margin:'8px 0',padding:10,border:'1px solid var(--line)',borderRadius:8}}>
      <strong>Deferred matchup</strong> · {pending.team1.join(' & ')} vs {pending.team2.join(' & ')}
      <p style={{fontSize:14}}>Will return when the rest and side rotation allow.{pending.after===games.length&&pending.rest?' '+pending.rest+' rests next.':''}</p>
      {canRun&&<button className="btn btn-secondary btn-sm" disabled={busy} onClick={()=>void savePlan({deferred:null})}>Undo deferral</button>}
    </div>}
    {move&&<div style={{margin:'8px 0',padding:12,border:'1px solid var(--line)',borderRadius:8}}>
      <strong>Move this matchup later?</strong>
      <p style={{fontSize:14}}>The next game changes, and this matchup returns when it fits the fair rotation.</p>
      {names.length>4?<label style={{display:'grid',gap:5}}>Who needs to rest next?
        <select value={rest} onChange={e=>setRest(e.target.value)} disabled={busy} style={{minHeight:44}}>
          <option value="">No particular player</option>{[...move.team1,...move.team2].map(n=><option key={n}>{n}</option>)}
        </select></label>:<p style={{fontSize:14}}>All four must play; this changes partners instead.</p>}
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>
        <button className="btn btn-primary" disabled={busy} onClick={()=>void savePlan({deferred:{...move,after:games.length,...(rest?{rest}:{})}})}>Move later</button>
        <button className="btn btn-secondary" disabled={busy} onClick={()=>setMove(null)}>Cancel</button>
      </div>
    </div>}
    {warning&&<p role="alert">{warning}</p>}
    {edit?<div>
      <p style={{marginTop:10}}>Keep everyone still playing checked. Uncheck anyone who left. The next lineup uses all completed games, including previous partners, opponents and rest turns. Scores and BAR stay on record.</p>
      {edit.roster.map(n=><label key={n} style={{display:'flex',alignItems:'center',gap:12,minHeight:46,borderBottom:'1px solid var(--line)'}}>
        <input type="checkbox" style={{width:22,height:22}} disabled={busy} checked={!edit.out.includes(n)} onChange={()=>setEdit({...edit,out:edit.out.includes(n)?edit.out.filter(v=>v!==n):[...edit.out,n]})}/>{n}
      </label>)}
      <p style={{margin:'10px 0'}}>{edit.roster.length-edit.out.length} still playing. {edit.roster.length-edit.out.length<4?'Doubles projections will pause.':'Only upcoming matchups will change.'}</p>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button className="btn btn-primary" disabled={busy} onClick={reset}>{busy?'Updating…':'Rebuild lineup'}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={()=>{setEdit(null);setWarning('')}}>Cancel</button>
      </div>
    </div>:<>
    {!!away.length&&<p style={{marginTop:8}}>Out for now · {away.join(', ')}{canRun?' · Use Reset lineup to bring someone back.':''}</p>}
    {names.length<4?<p>Waiting for four active players to project doubles.</p>:<>
    {!live&&<p style={{fontSize:14}}>Updates after each completed session. Start the session to launch a matchup.</p>}
    {error&&<p>Using rotation only. <button className="btn btn-secondary btn-sm" onClick={refetch}>Retry ratings</button></p>}
    {!data&&!error?<p>Balancing teams…</p>:<>
      {rows[0]&&card(rows[0],0)}
      {live&&rows[1]&&<article className="gd-ondeck" aria-label="Upcoming matchup"><div className="gd-eyebrow">On deck · Game {games.length+2}</div><div className="gd-next-match"><strong>{rows[1].team1.join(' & ')}</strong><span>vs</span><strong>{rows[1].team2.join(' & ')}</strong></div><div>Resting next · {rows[1].rest.join(', ')||'Nobody'}</div></article>}
      <details><summary style={{paddingTop:14,cursor:'pointer',fontWeight:700}}>{live?"More projected matchups":"Next 5 matchups"}</summary>
      {rows.slice(1).map((r,i)=>card(r,i+1))}</details>
    </>}
    <p style={{fontSize:14,marginTop:6}}>{names.length===6?'Play two, sit one. Follow the order to keep the rotation.':names.length===4?'All four play each game.':'Longest wait first, then rotate starts and breaks.'} {data?(plan.mode==='variety'?'New partners are prioritized over close odds.':'Teams balance skill and favor new partners and opponents.'):' '}</p>
    {!!games.length&&<details style={{marginTop:10}}>
      <summary style={{cursor:'pointer',fontWeight:600,padding:'6px 0'}}>Rotation history · {games.length} games</summary>
      {names.map(name=>{
        const played=games.map(g=>g.team1.includes(name)||g.team2.includes(name))
        const last=played[played.length-1]
        const run=played.length-1-played.lastIndexOf(!last)
        return <div key={name} style={{display:'flex',gap:8,justifyContent:'space-between',padding:'7px 0',borderBottom:'1px solid var(--line)',fontSize:14}}>
          <strong>{name}</strong><span>{played.filter(Boolean).length} played · {last?'Played':'Sat'} last {run}</span>
        </div>
      })}
      <small>Includes games marked “Not counted”. Time away counts as sitting out.</small>
    </details>}
    </>}
    </>}
  </section>
}
