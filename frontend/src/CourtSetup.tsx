import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Link, useSearchParams} from 'react-router-dom';
import {ArrowLeft, ArrowUpRight, Bluetooth, Camera, ChevronRight, FlaskConical, MonitorPlay, Settings, Volume2} from 'lucide-react';
import {useApi} from './hooks/useApi';
import {useAuth} from './context/AuthContext';
import {CameraSetup} from './CameraSetup';
import {CountdownOptions} from './components/ServeCountdown';
import {cameraSite, chooseSession, monitorPath, setupSessions, type CourtStatus} from './courtStatus';
import type {Game} from './types';
import './courtSetup.css';

const date = new Intl.DateTimeFormat('en-US', {
  timeZone:'America/Chicago',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',
});

export function useCourtStatus(eventId:string) {
  const {apiFetch}=useAuth();
  const [result,setResult]=useState<{id:string;status:CourtStatus|null}>();
  useEffect(()=>{
    if(!eventId)return;
    let live=true, working=false;
    const refresh=async()=>{
      if(working || document.hidden)return;
      working=true;
      try{
        const status=await apiFetch<CourtStatus>('/api/games/'+encodeURIComponent(eventId)+'/vision/status',{cache:'no-store',signal:AbortSignal.timeout(7000)});
        if(live)setResult({id:eventId,status});
      }catch{
        if(live)setResult({id:eventId,status:null});
      }finally{working=false}
    };
    void refresh();
    const timer=setInterval(refresh,2500);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)};
  },[apiFetch,eventId]);
  return result?.id===eventId ? result.status : undefined;
}

type PanelProps={id:string;status:CourtStatus|null|undefined; returnToGame?:()=>void};

function Equipment({id,status,returnToGame}:PanelProps) {
  const {isAdmin}=useAuth();
  const recording=status?.cameras?.some(c=>c.online&&['recording','saving'].includes(c.state));
  return <div className="cs-panels">
    <div className="cs-main">
      {status===null&&<div className="cs-alert">
        <p role="alert">Camera status unavailable. Retrying automatically.</p>
        <button type="button" className="btn btn-secondary"
          onClick={()=>window.dispatchEvent(new CustomEvent('barn-dji-setup',{detail:{event:Number(id)}}))}>
          <Bluetooth size={17}/> DJI controls
        </button>
      </div>}
      <CameraSetup key={id} eventId={id} status={status??null} canManage={!!status}/>
      <a className="cs-monitor" href={monitorPath(id)} target="_blank" rel="noopener noreferrer">
        <MonitorPlay size={20}/> Preview live feeds <ArrowUpRight size={16}/>
      </a>
    </div>
    <div className="cs-side">
      <section className="card">
        <h2><Volume2 size={19}/> Start signal</h2>
        {returnToGame
          ? <p>Choose the countdown and test the speaker on the starting positions screen before confirming a game.</p>
          : <CountdownOptions disabled={recording}/>}
        {!returnToGame&&recording&&<p>Change the signal between games.</p>}
      </section>
      <details className="card">
        <summary>Before you play</summary>
        <ul>
          <li>Check that the whole court is visible. Use landscape and 60 fps when available.</li>
          <li>Keep phones on Wi-Fi and power with the recording page open.</li>
          <li>Check Bluetooth and storage for each DJI. Keep this tab open on the paired tablet.</li>
          <li>Use the same tablet to test the speaker and confirm positions. Record the opening call on every camera to line up the footage.</li>
        </ul>
        {isAdmin&&!returnToGame&&<Link className="cs-link" to="/practice"><FlaskConical size={17}/> Test games <ChevronRight size={16}/></Link>}
      </details>
    </div>
  </div>;
}

// Keep the live screen mounted while adjusting cameras. Switching routes here
// would discard unsaved positions and interrupt the court remote's tag queue.
export function SetupOverlay({id,status,returnToGame,source}:Required<PanelProps>&{source:'Court Remote'|'game'}) {
  const close=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const trigger=document.activeElement;
    const background=document.querySelector<HTMLElement>('.main-content')?.parentElement;
    if(background)background.inert=true;
    close.current?.focus();
    return ()=>{
      if(background)background.inert=false;
      if(trigger instanceof HTMLElement)trigger.focus({preventScroll:true});
    };
  },[]);
  return createPortal(
    <div className="cs-overlay" role="dialog" aria-labelledby="court-setup-title"
      onKeyDown={event=>{if(event.key==='Escape')returnToGame()}}>
      <div className="court-setup">
        <header className="cs-head">
          <h1 id="court-setup-title" className="page-title">Court Setup</h1>
          <button ref={close} className="btn btn-primary" type="button" onClick={returnToGame}><ArrowLeft size={17}/> Back to {source}</button>
        </header>
        <Equipment id={id} status={status} returnToGame={returnToGame}/>
      </div>
    </div>,document.body);
}

export default function CourtSetup(){
  const {username,isAdmin}=useAuth();
  const [params,setParams]=useSearchParams();
  const {data,error,refetch}=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
  const sessions=setupSessions(data??[],username,isAdmin);
  const requested=params.get('event');
  const selected=chooseSession(sessions,requested,Date.now());
  const id=selected?.id;
  const complete=selected?.status==='completed';
  const status=useCourtStatus(!complete&&id?id:'');
  useEffect(()=>{
    // Lock the initial selection to its own URL, even if another game starts.
    if(id&&requested===null)setParams({event:id},{replace:true});
  },[id,requested,setParams]);
  useEffect(()=>{
    const timer=setInterval(()=>{if(!document.hidden)refetch()},15000);
    return ()=>clearInterval(timer);
  },[refetch]);

  return <div className="court-setup">
    <header className="cs-head">
      <h1 className="page-title">Court Setup</h1>
      <nav>
        <Link className="btn btn-secondary" to={id?'/events/'+id:'/gameday'}><ArrowLeft size={17}/> Gameday</Link>
        {id&&!complete&&<Link className="btn btn-primary" to={'/events/'+id+'?remote=1'}>Court Remote <ChevronRight size={17}/></Link>}
      </nav>
    </header>
    {error&&<p className="cs-alert" role="alert">{error} <button type="button" onClick={refetch}>Retry</button></p>}
    {data===null&&!error&&<p role="status">Checking sessions…</p>}
    {!!sessions.length&&<div className="cs-session">
      <label htmlFor="court-session"><Camera size={21}/> Session</label>
      <select id="court-session" value={id??''} onChange={e=>setParams({event:e.target.value})}>
        <option value="" disabled>Choose a session</option>
        {sessions.map(event=><option key={event.id} value={event.id}>
          {date.format(event.time)} CT · {event.place} · {event.status==='in_progress'?'Live':event.status==='completed'?'Finished':'Scheduled'}
        </option>)}
      </select>
    </div>}
    {data&&!selected&&<div className="cs-message card">
      <h2>{requested!==null?'Session unavailable':'No upcoming session'}</h2>
      <p>Camera controls are available to the host and admins for scheduled and live sessions.</p>
      <Link className="cs-link" to="/events">View events <ChevronRight size={16}/></Link>
    </div>}
    {id&&(complete?<div className="cs-message card">
       <h2>Session finished</h2><p>Choose a scheduled or live session to set up cameras.</p>
       <Link className="cs-link" to={'/barn-vision?event='+id}>View replays <ChevronRight size={16}/></Link>
    </div>:<Equipment id={id} status={status}/>)}
  </div>;
}

export function VisionAdmin(){
  return <section className="cs-admin card" aria-label="BARn Vision tools">
    <Link to="/court-setup"><Settings size={19}/>Court Setup<ChevronRight size={17}/></Link>
    <Link to="/barn-vision?tab=manage"><Camera size={19}/>Manage recordings<ChevronRight size={17}/></Link>
    <Link to="/barn-vision?tab=analytics"><MonitorPlay size={19}/>Video review<ChevronRight size={17}/></Link>
    <a href={cameraSite+'/?role=clips'} target="_blank" rel="noopener noreferrer"><MonitorPlay size={19}/>Raw footage<ArrowUpRight size={17}/></a>
    <a href={cameraSite+'/?mode=training&role=remote'} target="_blank" rel="noopener noreferrer"><FlaskConical size={19}/>Model training<ArrowUpRight size={17}/></a>
  </section>;
}
