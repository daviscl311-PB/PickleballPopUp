import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Link,Navigate,useSearchParams} from 'react-router-dom';
import {useApi,useNotification} from './hooks/useApi';
import {useAuth} from './context/AuthContext';
import type {Game} from './types';
import Library from './ReplayLibrary';
import RallyTags from './RallyTags';
import UploadRecording from './UploadRecording';
import type {ArchiveEvent,Catalog,Item,Label} from './visionArchive';
import Manage from './ManageRecordings';
import published from './replay22.json';
import './visionLibrary.css';

type Mark={event:number; sgid:number; rally:number; labels:Label[]|null; saved:boolean};
type Archive={events:ArchiveEvent[]; assets:{gid:number;asset:string}[]; marks:Mark[]};
const replay=published as unknown as Catalog;
const publicPage='https://barn-rally-replay.feynylon16.chatgpt.site/';
const reference=(p:{sgid:number;rally:number})=>p.sgid+':'+p.rally;

function Browse(){
 const {isAdmin,username,apiFetch}=useAuth();
 const {data,error,refetch}=useApi<Archive>('/api/games/vision/archive');
 const sessions=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
 const live=sessions.data?.find(g=>(g.status??g.Status)==='in_progress');
 const liveId=Number(live?.gid??live?.GID)||undefined;
 const {data:active,refetch:refreshLive}=useApi<{status:string,startedat:string|null,endedat:string|null}[]>(liveId?'/api/games/'+liveId+'/subgames':'');
 const [editing,edit]=useState<Item>();
 const [changes,setChanges]=useState<Record<string,Mark>>({});
 const [ticket,setTicket]=useState<'pending'|'ready'|'failed'>('pending');
 const {Notification,show}=useNotification();
 const inflight=useRef(new Set<string>());
 const needsTicket=!!data?.assets.length;
 const authorize=useCallback(async()=>{
   try{
     await apiFetch('/api/games/vision/media/session',{method:'POST'});
     setTicket('ready');
   }catch{setTicket('failed')}
 },[apiFetch]);
 useEffect(()=>{
   if(!needsTicket)return;
   void authorize();
   let last=Date.now();
   function renew(){
     if(document.hidden||Date.now()-last<20*60_000)return;
     last=Date.now();void authorize();
   }
   const tick=window.setInterval(renew,60_000);
   document.addEventListener('visibilitychange',renew);
   return()=>{window.clearInterval(tick);document.removeEventListener('visibilitychange',renew)};
 },[needsTicket,authorize]);
 useEffect(()=>{
   const timer=window.setInterval(()=>{
     if(document.hidden)return;
     sessions.refetch();
     if(liveId)refreshLive();
   },30000);
   return()=>clearInterval(timer);
 },[sessions.refetch,refreshLive,liveId]);

 // Unedited files only appear once a verified, complete copy is accessible.
 // Keep the published edit independent of the private camera's login.
 const events=useMemo(()=>data?.events.map(e=>({...e,games:e.games.map(g=>({...g,
   clips:g.clips.map(c=>({...c,available:ticket==='ready'&&c.available===true}))
 }))}))??[],[data,ticket]);
 const catalogs=useMemo(()=>{
   if(!data?.events.some(e=>e.id===replay.event&&e.day===replay.day))return [];
   const marks=new Map(data.marks.filter(m=>m.event===replay.event).map(m=>[reference(m),m]));
   return [{...replay,points:replay.points.map(p=>{
     const mark=changes[reference(p)]??marks.get(reference(p));
     return {...p,publicReplay:true,labels:mark?.labels??p.labels,saved:mark?.saved??false};
   })}];
 },[data,changes]);
 async function write(item:Item,patch:{saved?:boolean;labels?:Label[]}){
   if(!item.point||inflight.current.has(item.id))throw Error('Please wait for the current change to save.');
   inflight.current.add(item.id);
   try{
     const result=await apiFetch<Mark>('/api/games/vision/mark',{method:'POST',body:JSON.stringify({
       event:item.event.id,sgid:item.game.sgid,rally:item.point.rally,...patch
     })});
     setChanges(last=>({...last,[reference(result)]:result}));
   }finally{inflight.current.delete(item.id)}
 }
 function favorite(item:Item){
   if(inflight.current.has(item.id))return;
   void write(item,{saved:!item.point?.saved}).catch(()=>show('Could not update Favorites. Try again.','error'));
 }
 if(!data&&error)return <div className="bv"><h1>BARn Vision</h1>
   <div className="bvCall" role="alert">{error} <button onClick={refetch}>Retry</button></div>
   <a className="bvMinor" href={publicPage}>Watch public replays</a></div>;
 if(!data||(needsTicket&&ticket==='pending'))return <div className="bv"><p role="status">Loading footage…</p></div>;
 return <>
  <Library events={events} catalogs={catalogs} onTag={edit} editing={!!editing} onFavorite={favorite}
    notice={error??(needsTicket&&ticket==='failed'?'Private recordings could not be opened.':'')}
    onUpdate={()=>{refetch();if(needsTicket)void authorize()}}
    onManage={isAdmin?'/barn-vision?tab=manage':undefined}
    liveId={active?.some(g=>g.status==='in_progress'&&g.startedat&&!g.endedat)?liveId:undefined}/>
  {editing&&<RallyTags key={editing.id} item={editing} onClose={()=>edit(undefined)} onSave={labels=>write(editing,{labels})}/>}
  {Notification}
 </>;
}
export default function BarnVision(){
 const {isAdmin,username}=useAuth();
 const [params]=useSearchParams();
 const tab=params.get('tab'),id=Number(params.get('event'))||undefined;
 if(tab==='cameras')return <Navigate replace to={'/court-setup'+(id?'?event='+id:'')}/>;
 if(tab==='manage'&&isAdmin)return <>
  <Link style={{color:'#d3ff52'}} to="/barn-vision">Back to BARn Vision</Link>
  <h1 className="page-title" style={{color:'white'}}>Manage recordings</h1>
  <UploadRecording/><Manage eventId={id}/></>;
 return <Browse key={username}/>;
}
