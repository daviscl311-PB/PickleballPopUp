import {useCallback,useEffect,useRef,useState} from 'react';
import {Link,Navigate,useSearchParams} from 'react-router-dom';
import {useApi} from './hooks/useApi';
import {useAuth} from './context/AuthContext';
import {canSetUp} from './courtStatus';
import type {Game} from './types';
import Library,{replayOrigin} from './ReplayLibrary';
import type {ArchiveEvent,Catalog} from './visionArchive';
import Manage from './ManageRecordings';
import './visionLibrary.css';

// Keep video and bookmarks in the private player. Only the signed-in account
// can read or update its own copy of the rally timings and tags.
function Browse(){
 const {isAdmin,username,apiFetch}=useAuth();
 const {data,error,refetch}=useApi<{events:ArchiveEvent[],catalogs?:Catalog[]}>('/api/games/vision/archive');
 const sessions=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
 const [initial]=useSearchParams();
 const [catalogs,setCatalogs]=useState<Catalog[]>([]);
 const [blocked,setBlocked]=useState(false);
 const [embed,setEmbed]=useState(false);
 const [status,setStatus]=useState('');
 const popup=useRef<Window|null>(null);
 const [syncing,setSyncing]=useState(false);
 const file=useRef<HTMLInputElement>(null);
 const [writing,setWriting]=useState(false);
 const persist=useCallback(async(c:Catalog,reply?:Window|null)=>{
   if(!c||!Array.isArray(c.points)||c.points.length>1000||!c.points.length){
    setStatus('Choose a rally index from the private player.');return;
   }
   setWriting(true);
   try{
    const points=c.points.map(({index,sgid,game,rally,shots,seconds,startMs,endMs,labels})=>({index,sgid,game,rally,shots,seconds,startMs,endMs,labels}));
    await apiFetch('/api/games/vision/archive',{method:'POST',body:JSON.stringify({catalog:{event:c.event,day:c.day,points}})});
    setCatalogs([{...c,games:[]}]);
    setStatus(points.length+' rallies synced to your account.');
    setSyncing(false);
    refetch();
    if(reply&&!reply.closed)reply.postMessage({type:'barn:stored'},replayOrigin);
   }catch{setStatus('Could not sync this index. Check that the session matches your account and retry.')}
   finally{setWriting(false)}
 },[apiFetch,refetch]);
 function connect(){
   setSyncing(true);
   popup.current=window.open(replayOrigin+'/?catalog=sync','_blank','popup,width=540,height=480');
   setStatus('Syncing rally counts and tags…');
   setTimeout(()=>setStatus(s=>s==='Syncing rally counts and tags…'?'If sync did not finish, download the rally index from the private player and import it here.':s),7500);
 }

 const [rev,setRev]=useState(0);
 const box=useRef<HTMLIFrameElement>(null);
 const live=sessions.data?.find(g=>(g.status??g.Status)==='in_progress');
 const liveId=Number(live?.gid??live?.GID)||undefined;
 const {data:active,refetch:refreshLive}=useApi<{status:string,startedat:string|null,endedat:string|null}[]>(liveId?'/api/games/'+liveId+'/subgames':'');
 const canManage=isAdmin||sessions.data?.some(g=>canSetUp(g,username,isAdmin));
 const latest=useRef(0);
 useEffect(()=>{
  setBlocked(false);
  const timer=setTimeout(()=>setBlocked(true),5000);
  function sync(e:MessageEvent){
   if(e.origin!==replayOrigin||e.data?.type!=='barn:archive'||!e.source)return;
   const connected=e.source===popup.current;
   if(!connected&&e.source!==box.current?.contentWindow)return;
   const c=e.data.catalog;
   if(!c||!Number.isInteger(c.event)||!Array.isArray(c.points)||!Array.isArray(c.games))return;
   if(connected){void persist(c,popup.current);return}
   if(e.data.offline)return;
   clearTimeout(timer);setEmbed(true);setCatalogs([c]);setBlocked(false);
  }
  window.addEventListener('message',sync);
  return()=>{clearTimeout(timer);window.removeEventListener('message',sync)};
 },[rev,persist]);
 const refresh=()=>{refetch();if(embed)setRev(n=>n+1)};
 useEffect(()=>{
  const tick=()=>{if(document.hidden)return;sessions.refetch();if(liveId)refreshLive();
   if(Date.now()-latest.current>55000){refetch();latest.current=Date.now()}};
  const handle=window.setInterval(tick,20000);
  document.addEventListener('visibilitychange',tick);
  return()=>{clearInterval(handle);document.removeEventListener('visibilitychange',tick)};
 },[sessions.refetch,refreshLive,liveId,refetch]);
 const indexed=data?[...(data.catalogs??[]).filter(c=>!catalogs.some(n=>n.event===c.event)),...catalogs].filter(c=>data.events.some(e=>e.id===c.event&&e.day===c.day)):[];
 const msg=error?'Recording list unavailable. Please try again.':'';
 const tools=!embed&&data&&<div className="bvSync">
  {!indexed.length&&<span>Connect the private player to browse individual rallies, tags and shot counts.</span>}
  <button onClick={connect} disabled={writing}>{indexed.length?'Sync tags':'Sync rallies'}</button>
  {syncing&&<><button onClick={()=>file.current?.click()} disabled={writing}>Import index</button>
   <a href={replayOrigin+'/?catalog=sync'} target="_blank" rel="noreferrer">Get index</a>
   <input hidden type="file" ref={file} accept=".json,application/json" onChange={async e=>{
    const f=e.target.files?.[0];e.target.value='';if(!f)return;
    try{if(f.size>180000)throw Error();await persist(JSON.parse(await f.text()))}
    catch{setStatus('Choose the JSON index from the private player.')}
   }}/></>}
  {status&&<span role="status">{status}</span>}
 </div>;
 return <>
  <iframe hidden aria-hidden="true" tabIndex={-1} key={rev} title="Private replay index" src={replayOrigin+'/?catalog=1'} ref={box} onLoad={()=>box.current?.contentWindow?.postMessage({type:'barn:request'},replayOrigin)}/>
  <Library direct={!embed} tools={tools} events={data?.events??[]} catalogs={indexed} loading={(!data&&!error)||(!blocked&&!indexed.length&&!error)}
    notice={msg} initial={initial} onUpdate={refresh} onManage={canManage?'/barn-vision?tab=manage':undefined}
    liveId={active?.some(g=>g.status==='in_progress'&&g.startedat&&!g.endedat)?liveId:undefined}/>
 </>
}
export default function BarnVision(){
 const [params]=useSearchParams();
 const tab=params.get('tab'),id=Number(params.get('event'))||undefined;
 if(tab==='cameras')return <Navigate replace to={'/court-setup'+(id?'?event='+id:'')}/>;
 if(tab==='manage')return <><Link style={{color:'#d3ff52'}} to="/barn-vision">BARn Vision</Link><h1 className="page-title" style={{color:'white'}}>Manage recordings</h1><Manage eventId={id}/></>;
 return <Browse/>;
}
