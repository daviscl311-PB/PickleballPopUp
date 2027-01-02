import {useEffect,useRef,useState} from 'react';
import {Link,Navigate,useSearchParams} from 'react-router-dom';
import {useApi} from './hooks/useApi';
import {useAuth} from './context/AuthContext';
import {canSetUp} from './courtStatus';
import type {Game} from './types';
import Library,{replayOrigin} from './ReplayLibrary';
import type {ArchiveEvent,Catalog} from './visionArchive';
import Manage from './ManageRecordings';
import './visionLibrary.css';

// Only a signed-in viewer of the private replay can supply its index.
// Nothing from the index, including personal bookmarks, is written to the scorebook.
function Browse(){
 const {isAdmin,username}=useAuth();
 const {data,error,refetch}=useApi<{events:ArchiveEvent[]}>('/api/games/vision/archive');
 const sessions=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
 const [initial]=useSearchParams();
 const [catalogs,setCatalogs]=useState<Catalog[]>([]);
 const [blocked,setBlocked]=useState(false);
 const [rev,setRev]=useState(0);
 const box=useRef<HTMLIFrameElement>(null);
 const live=sessions.data?.find(g=>(g.status??g.Status)==='in_progress');
 const liveId=Number(live?.gid??live?.GID)||undefined;
 const {data:active,refetch:refreshLive}=useApi<{status:string,startedat:string|null,endedat:string|null}[]>(liveId?'/api/games/'+liveId+'/subgames':'');
 const canManage=isAdmin||sessions.data?.some(g=>canSetUp(g,username,isAdmin));
 const latest=useRef(0);
 useEffect(()=>{
  setBlocked(false);
  const timer=setTimeout(()=>setBlocked(true),9500);
  function sync(e:MessageEvent){
   if(e.origin!==replayOrigin||e.source!==box.current?.contentWindow||e.data?.type!=='barn:archive')return;
   const c=e.data.catalog;
   if(!c||!Number.isInteger(c.event)||!Array.isArray(c.points)||!Array.isArray(c.games))return;
   clearTimeout(timer);setCatalogs([c]);setBlocked(false);
  }
  window.addEventListener('message',sync);
  return()=>{clearTimeout(timer);window.removeEventListener('message',sync)};
 },[rev]);
 const refresh=()=>{refetch();setRev(n=>n+1)};
 useEffect(()=>{
  const tick=()=>{if(document.hidden)return;sessions.refetch();if(liveId)refreshLive();
   if(Date.now()-latest.current>55000){refetch();latest.current=Date.now()}};
  const handle=window.setInterval(tick,20000);
  document.addEventListener('visibilitychange',tick);
  return()=>{clearInterval(handle);document.removeEventListener('visibilitychange',tick)};
 },[sessions.refetch,refreshLive,liveId,refetch]);
 const indexed=data?catalogs.filter(c=>data.events.some(e=>e.id===c.event)):[];
 const msg=error?'Recording list unavailable. Please try again.':blocked&&!indexed.length?'The private rally index is unavailable here.':'';
 return <>
  <iframe hidden aria-hidden="true" tabIndex={-1} key={rev} title="Private replay index" src={replayOrigin+'/?catalog=1'} ref={box} onLoad={()=>box.current?.contentWindow?.postMessage({type:'barn:request'},replayOrigin)}/>
  <Library events={data?.events??[]} catalogs={indexed} loading={(!data&&!error)||(!blocked&&!catalogs.length&&!error)}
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
