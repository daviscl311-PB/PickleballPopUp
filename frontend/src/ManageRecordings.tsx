import {useEffect, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {ArrowUpRight, ChartNoAxesCombined, Film, Play} from 'lucide-react';
import {useAuth} from './context/AuthContext';
import {coverage, markerPosition} from './coverage';
import {cameraSite, setupSessions} from './courtStatus';
import {useApi} from './hooks/useApi';
import type {Game} from './types';
import type {Clip, Game as ArchiveGame, Marker} from './visionArchive';
import './manageRecordings.css';

type Recording = Clip & {sgid:number};
type Tap = Marker & {sgid:number};
type Match = Omit<ArchiveGame,'clips'|'markers'|'number'|'scoreOnly'>;
type Status = {clips:Recording[]; scoreOnly?:number[]};
type Props = {eventId?:number};

const zone='America/Chicago';
const date = new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',year:'numeric'});
const time = new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit',second:'2-digit'});
const stamp=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
const names=(game:Match)=>game.team1.join(' & ')+' vs '+game.team2.join(' & ');
const finished=(game:Match)=>game.status==='completed'||game.status==='uncounted';
const states:Record<string,string>={
  verified:'Cloud verified',recording:'Recording reported',local:'On recording device',
  error:'Check recording or transfer',uploading:'Uploading',
};

function watch(id:string, tab:'footage'|'analytics', clip?:string, at?:number){
  const search=new URLSearchParams({role:'vision',tab,event:id});
  if(clip)search.set('clip',clip);
  if(at!==undefined)search.set('at',String(at));
  return cameraSite+'/?'+search;
}

function ClipRow({id,match,clip,taps}:{id:string;match:Match;clip:Recording;taps:Tap[]}){
  const note=coverage(clip,match);
  const playable=clip.status==='verified';
  const links=playable?taps.flatMap(tap=>{
    const at=markerPosition(tap.tapped,clip);
    return at===null?[]:[{at,tap}];
  }):[];
  return <div className="bmClip">
    <div className="bmRow">
      <strong>{clip.camera_name||'Court camera'}</strong>
      {clip.duration_ms!=null&&<span>{stamp(clip.duration_ms/1000)}</span>}
      <span data-status={clip.status}>{states[clip.status]??clip.status}</span>
      {playable&&<a className="bmPlay" href={watch(id,'footage',clip.clip)}><Play size={14}/> Play recording</a>}
    </div>
    <p className={/Partial|Short|unconfirmed|Check first/.test(note)?'bmCaution':''}>{note}</p>
    {links.length>0&&<div className="bmJump" aria-label="Jump to a court event">
      {links.map(({at,tap})=><a key={tap.marker} href={watch(id,'footage',clip.clip,at)}>
        <b>{stamp(at)}</b> {tap.player||'All players'} · {tap.kind}
      </a>)}
    </div>}
  </div>;
}

function Recordings({id}:{id:string}){
  const {apiFetch}=useAuth();
  const [games,setGames]=useState<Match[]|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [markers,setMarkers]=useState<Tap[]>([]);
  const [error,setError]=useState(false);
  const [marking,setMarking]=useState<number>();
  const [saveError,setSaveError]=useState('');
  const [player,setPlayer]=useState('');
  const [angle,setAngle]=useState('');
  const [gameId,setGameId]=useState('');
  const base='/api/games/'+encodeURIComponent(id);

  useEffect(()=>{
    // Invalidate any in-flight status request before changing coverage.
    if(marking!==undefined)return;
    let active=true, working=false;
    async function refresh(){
      if(working||document.hidden)return;
      working=true;
      const options:RequestInit={cache:'no-store',signal:AbortSignal.timeout(10000)};
      const [state,matches,taps]=await Promise.allSettled([
        apiFetch<Status>(base+'/vision/status',options),
        apiFetch<Match[]>(base+'/subgames',options),
        apiFetch<{rows:Tap[]}>(base+'/markers',options),
      ]);
      working=false;
      if(!active)return;
      setStatus(state.status==='fulfilled'?state.value:null);
      if(matches.status==='fulfilled')setGames(matches.value);
      if(taps.status==='fulfilled')setMarkers(taps.value.rows);
      setError([state,matches,taps].some(r=>r.status==='rejected'));
    }
    void refresh();
    const timer=setInterval(refresh,3500);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      active=false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[base,apiFetch,marking]);

  async function mark(sgid:number,value:boolean){
    if(marking!==undefined)return;
    setMarking(sgid);
    setSaveError('');
    try{
      await apiFetch(base+'/vision/score-only/'+sgid,{method:'PUT',body:JSON.stringify({value})});
      setStatus(old=>old&&{...old,scoreOnly:[...(old.scoreOnly??[]).filter(n=>n!==sgid),...(value?[sgid]:[])]});
    }catch(e){setSaveError(e instanceof Error?e.message:'Could not update video status. Try again.')}
    finally{setMarking(undefined)}
  }

  const clips=status?.clips??[];
  const angles=[...new Set(clips.map(c=>c.camera_name).filter((a):a is string=>!!a))].sort();
  const verified=clips.filter(c=>c.status==='verified').length;
  const search=player.trim().toLowerCase();
  const filtered=!!(search||gameId||angle);
  const matches=(games??[]).map((game,index)=>{
    const takes=clips.filter(c=>c.sgid===game.sgid);
    // Any newer recording supersedes the score-only designation.
    const scoreOnly=!takes.length&&!!status?.scoreOnly?.includes(game.sgid);
    return {game,number:index+1,takes,scoreOnly,taps:markers.filter(m=>m.sgid===game.sgid)};
  });
  const missing=matches.filter(({game,takes,scoreOnly})=>finished(game)&&!scoreOnly&&
    !takes.some(c=>['local','uploading','verified'].includes(c.status))).length;
  const visible=matches.filter(({game,takes})=>
    (!gameId||String(game.sgid)===gameId)&&
    (!angle||takes.some(c=>c.camera_name===angle))&&
    (!search||[...game.team1,...game.team2].some(name=>name.toLowerCase().includes(search))));

  return <>
    <nav className="bmLinks" aria-label="Recording tools">
      <a href={watch(id,'footage')}><Film size={17}/> Raw footage <ArrowUpRight size={14}/></a>
      <a href={watch(id,'analytics')}><ChartNoAxesCombined size={17}/> Video review <ArrowUpRight size={14}/></a>
      <Link to={'/history/'+id}>Results</Link>
    </nav>
    {error&&<p className="bmNotice" role="status">Some session data is unavailable. Retrying…</p>}
    {saveError&&<p className="bmNotice" role="alert">{saveError}</p>}
    {!error&&(!status||!games)&&<p role="status">Checking saved recordings…</p>}
    {games&&status&&<>
      <div className="bmRow">
        <h2>Game recordings</h2>
        <span>{games.length} games · {verified} verified clips · {markers.length} court events</span>
      </div>
      {missing>0&&<p role="status" className="bmNotice">
        {missing} completed {missing===1?'game has':'games have'} no confirmed saved footage. Check the recording devices.
      </p>}
      <div className="bmFilters">
        <label>Player<input type="search" value={player} onChange={e=>setPlayer(e.target.value)} placeholder="Search player"/></label>
        <label>Game<select value={gameId} onChange={e=>setGameId(e.target.value)}>
          <option value="">All games</option>
          {matches.map(({game,number})=><option value={game.sgid} key={game.sgid}>Game {number} · {names(game)}</option>)}
        </select></label>
        <label>Camera angle<select value={angle} onChange={e=>setAngle(e.target.value)}>
          <option value="">All angles</option>
          {angles.map(a=><option key={a}>{a}</option>)}
        </select></label>
        {filtered&&<button onClick={()=>{setPlayer('');setGameId('');setAngle('')}}>Clear filters</button>}
      </div>
      {!visible.length&&<p>{filtered?'No games match these filters.':'No games recorded for this session yet.'}</p>}
      {visible.map(({game,number,takes,scoreOnly,taps})=><article key={game.sgid}>
        <div className="bmRow">
          <b className="bmNumber">Game {number}</b>
          <h3>{names(game)}</h3>
          <strong className="bmResult">{game.team1score!=null&&game.team2score!=null?
            game.team1score+' – '+game.team2score:game.status==='in_progress'?'Live':'Not scored'}</strong>
        </div>
        {takes.filter(c=>!angle||c.camera_name===angle).map(c=>
          <ClipRow key={c.clip} clip={c} id={id} match={game} taps={taps}/>)}
        {!takes.length&&<div className="bmRow bmClip">
          <p className={finished(game)&&!scoreOnly?'bmCaution':''}>{scoreOnly?'Score only · excluded from video stats':'No camera clip reported.'}</p>
          {finished(game)&&<button disabled={marking!==undefined} onClick={()=>void mark(game.sgid,!scoreOnly)}>
            {marking===game.sgid?'Saving…':scoreOnly?'Undo score only':'Mark score only'}
          </button>}
        </div>}
        {taps.length>0&&<details>
          <summary>{taps.length} court {taps.length===1?'event':'events'}</summary>
          {taps.map(m=><p key={m.marker}>{time.format(m.tapped)} CT · {m.player||'All players'} · {m.kind}</p>)}
        </details>}
      </article>)}
    </>}
  </>;
}

export default function Manage({eventId}:Props){
  const {username,isAdmin}=useAuth();
  const {data,error,refetch}=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
  const [params,setParams]=useSearchParams();
  const sessions=setupSessions(data??[],username,isAdmin);
  const requested=params.get('event')??(eventId!=null?String(eventId):null);
  const selected=requested!==null?sessions.find(s=>s.id===requested):
    sessions.find(s=>s.status==='in_progress')??
    sessions.find(s=>date.format(s.time)===date.format(Date.now()))??
    sessions.find(s=>s.status==='completed')??sessions[0];

  useEffect(()=>{
    // Keep this picker stable while activity in other sessions changes.
    if(selected&&requested===null)setParams({tab:'manage',event:selected.id},{replace:true});
  },[selected?.id,requested,setParams]);
  useEffect(()=>{
    const timer=setInterval(()=>{if(!document.hidden)refetch()},15000);
    return ()=>clearInterval(timer);
  },[refetch]);

  return <section className="bvManage" aria-label="Manage recordings">
    {error&&<p role="alert" className="bmNotice">{error} <button onClick={refetch}>Retry</button></p>}
    {!data&&!error&&<p role="status">Loading sessions…</p>}
    {!!sessions.length&&<label>Session
      <select value={selected?.id??''} onChange={e=>setParams({tab:'manage',event:e.target.value},{replace:true})}>
        <option value="" disabled>Choose a session</option>
        {sessions.map(s=><option key={s.id} value={s.id}>
          {date.format(s.time)} · {s.place} · {s.status==='completed'?'Finished':s.status==='in_progress'?'Live':'Scheduled'} · #{s.id}
        </option>)}
      </select>
    </label>}
    {data&&!selected&&<p>This session is unavailable. Only its host or an admin can manage recordings.</p>}
    {selected&&<Recordings key={username+':'+selected.id} id={selected.id}/>}
  </section>;
}
