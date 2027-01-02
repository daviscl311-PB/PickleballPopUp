import {useEffect,useRef,useState} from 'react';
import {useAuth} from './context/AuthContext';
import {useApi} from './hooks/useApi';
import type {ArchiveEvent} from './visionArchive';

type State={size:number;fileId:string;received:number;chunkSize:number;parts:number[];complete:boolean};
async function identify(file:File){
 const sample=await new Blob([String(file.size),file.slice(0,65536),file.slice(-65536)]).arrayBuffer();
 const digest=await crypto.subtle.digest('SHA-256',sample);
 return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}
export default function UploadRecording(){
 const {apiFetch}=useAuth();
 const {data,refetch,error}=useApi<{events:ArchiveEvent[]}>('/api/games/vision/archive');
 const [target,setTarget]=useState('');
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [progress,setProgress]=useState(0);
 const input=useRef<HTMLInputElement>(null);
 const abort=useRef<AbortController|null>(null);
 const recordings=data?.events.flatMap(e=>e.games.flatMap(g=>g.clips.filter(c=>!c.available&&c.status==='verified').map(c=>({
    key:e.id+'-'+c.clip,label:e.day+' · Game '+g.number+' · '+g.team1.join(' & ')+' vs '+g.team2.join(' & ')+' · '+(c.camera_name||'Court camera')
 }))))??[];
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function add(files:File[]){
   if(!files.length||busy)return;
   const controller=abort.current=new AbortController();
   const signal=controller.signal;
   setBusy(true);setProgress(0);
   try{
    const queue=files.map(file=>{
      const key=target||file.name.replace(/\.(mp4|webm)$/i,'');
      const recording=recordings.find(r=>r.key===key);
      if(!recording||!file.size)throw Error('Select the matching game, then choose its video file.');
      return {...recording,file};
    });
    for(const [i,{key,file,label}] of queue.entries()){
      const path='/api/games/vision/upload/'+key.replace('-','/');
      const status=()=>apiFetch<State>(path,{signal});
      setNotice('Importing '+(i+1)+' of '+queue.length+' · '+label);
      const [state,fileId]=await Promise.all([status(),identify(file)]);
      if(state.size&&(state.fileId!==fileId||state.size!==file.size))throw Error('This recording already has a different file. Choose the original file to resume.');
      if(state.complete)continue;
      const stride=state.chunkSize;
      let uploaded=state.received;
      const update=()=>setProgress(Math.floor(100*(i+uploaded/file.size)/queue.length));
      update();
      const missing=Array.from({length:Math.ceil(file.size/stride)},(_,i)=>i).filter(n=>!state.parts.includes(n));
      async function send(part:number){
        const start=part*stride,end=Math.min(file.size,start+stride);
        for(let attempt=0;;attempt++){
          try{
            const next=await apiFetch<State>(path,{method:'POST',signal,headers:{
              'Content-Type':'application/octet-stream','X-File-Id':fileId,
              'Content-Range':'bytes '+start+'-'+(end-1)+'/'+file.size
            },body:file.slice(start,end)});
            uploaded=Math.max(uploaded,next.received);update();
            return;
          }catch(err){
            if(signal.aborted||attempt>=3)throw err;
            await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
          }
        }
      }
      if(missing[0]===0)await send(missing.shift()!);
      await Promise.all(Array.from({length:3},async()=>{
        while(missing.length&&!signal.aborted)await send(missing.shift()!);
      }));
      if(!(await status()).complete)throw Error('Recording incomplete. Choose the same file to resume.');
    }
    setNotice(queue.length===1?'Recording ready in BARn Vision.':queue.length+' recordings ready in BARn Vision.');
   }catch(err){
     const paused=signal.aborted;
     controller.abort();
     setNotice(paused?'Paused. Choose the same file to resume.':(err instanceof Error?err.message:'Transfer failed.')+' Completed files are safe.');
   }finally{setBusy(false);setTarget('');refetch()}
 }
 return <details className="bvImport">
   <summary>Add private recordings</summary>
   <p>Import verified camera footage for established players and admins. Select a game for a single MP4, or match a batch by filename using event number, a hyphen and clip ID.</p>
   <select aria-label="Recording to import" disabled={busy} value={target} onChange={e=>setTarget(e.target.value)}>
    <option value="">Match by filename</option>
    {recordings.map(r=><option key={r.key} value={r.key}>{r.label}</option>)}
   </select>
   <input ref={input} hidden type="file" multiple={!target} accept=".mp4,.webm" onChange={e=>{
     const files=Array.from(e.target.files??[]);e.target.value='';void add(files);
   }}/>
   {busy?<><progress value={progress} max="100" aria-label="Upload progress"/><button className="btn btn-secondary" onClick={()=>abort.current?.abort()}>Pause upload</button></>:
     <button className="btn btn-secondary" disabled={!recordings.length} onClick={()=>input.current?.click()}>Add recordings</button>}
   <p role="status">{error||((busy?progress+'% · ':'')+notice)||(data&&!recordings.length?'No verified recordings awaiting import.':'')}</p>
 </details>;
}
