"use client";
import {useEffect,useState} from 'react';
import {animals,drawAnimal,countdownTick,type Animal} from './serveCue';

type Mode='off'|'screen'|'animals';
const key='barn.serve-countdown.v1';
let preference:Mode|undefined;
let last:string|null=null;
let sound:AudioContext|undefined,playing:AudioBufferSourceNode|undefined;
type Check=()=>Promise<boolean>;
let announce:((check?:Check)=>void)|undefined;
const tracks=new Map<Animal,Promise<AudioBuffer|null>>();
function readMode():Mode {
 if(preference)return preference;
 try {const m=localStorage.getItem(key);if(m==='screen'||m==='off')return m;}catch{/* private mode */}
 return 'animals';
}
// Unlock media output on the tap, before waiting on the scorebook or cameras.
function enableAudio(){
 try{
   const Audio=window.AudioContext||(window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
   if(!Audio)return;
   if(!sound||sound.state==='closed')sound=new Audio();
   if(sound.state!=='running')void sound.resume().catch(()=>{});
   const ctx=sound;
   for(const animal of animals)if(!tracks.has(animal)){
    tracks.set(animal,fetch('/barn-'+animal+'.mp3',{cache:'force-cache'})
     .then(r=>{if(!r.ok)throw Error();return r.arrayBuffer()})
     .then(bytes=>ctx.decodeAudioData(bytes)).catch(()=>{tracks.delete(animal);return null}));
   }
 }catch{/* The countdown also works silently. */}
}
function choose(){
 try{last=localStorage.getItem(key+'.last')||last}catch{/* tab only */}
 return drawAnimal(last);
}
function play(animal:Animal,buffer:AudioBuffer|null,remember:boolean){
 if(!buffer||!sound||sound.state!=='running')return false;
 try {
   playing?.stop();
   const source=sound.createBufferSource();
   source.buffer=buffer;source.connect(sound.destination);
   source.onended=()=>{source.disconnect();if(playing===source)playing=undefined};
   source.start();playing=source;
   if(remember){last=animal;try{localStorage.setItem(key+'.last',animal)}catch{/* tab only */}}
   return true;
 }catch{return false}
}
export function CountdownOptions({disabled=false}:{disabled?:boolean}){
 const [mode,setMode]=useState<Mode>('animals'),[message,setMessage]=useState('');
 useEffect(()=>setMode(readMode()),[]);
 function select(next:Mode){
   preference=next;setMode(next);setMessage('');
   try{localStorage.setItem(key,next)}catch{/* Use this tab only. */}
   if(next==='animals')enableAudio();
 }
 async function test(){
  enableAudio();const animal=choose();setMessage('Loading sound…');
  const data=await tracks.get(animal);
  setMessage(data&&play(animal,data,false)?'Test · '+animal:'Sound unavailable. Check media volume and try again.');
 }
 return <div style={{font:'600 15px/1.4 system-ui',margin:'8px auto',textAlign:'center'}}>
   <label>8s countdown{' '}
    <select aria-label="8 second countdown" disabled={disabled} style={{borderRadius:8,padding:'8px 10px',width:'auto',background:'#133638',color:'white',border:'1px solid #75a49c',font:'inherit'}} value={mode} onChange={e=>select(e.target.value as Mode)}>
     <option value="animals">Random animal</option><option value="screen">Silent</option><option value="off">Off</option>
    </select>
   </label>{' '}
   {mode==='animals'&&<button type="button" className="small" disabled={disabled} onClick={()=>void test()}>Test speaker</button>}
   {mode==='animals'&&<div role="status" style={{marginTop:4,fontSize:13}}>{message||'One call at zero. Connect the speaker to this tablet.'}</div>}
 </div>
}
// Only the initiating screen calls this after its first confirmation succeeds.
export function prepareCountdown(check:Check=async()=>true){
 const mode=readMode();
 if(mode==='animals')enableAudio();
 const path=location.pathname+location.search,host=announce;
 let used=false;
 return ()=>{
   if(used||mode==='off'||!host||host!==announce||path!==location.pathname+location.search||document.hidden)return;
   used=true;host(check);
 };
}
export const cancelCountdown=()=>announce?.();
export function ServeCountdown(){
 const [label,setLabel]=useState(''),[note,setNote]=useState('');
 useEffect(()=>{
  let handle:number|undefined,closing:number|undefined;
  function cancel(){clearInterval(handle);clearTimeout(closing);setLabel('')}
  function start(check?:Check){
   cancel();
   if(!check)return;
   const path=location.pathname+location.search,mode=readMode(),start=performance.now(),animal=choose();
   let buffer:AudioBuffer|null=null,ready=false,polling=false,next=0,checked=-Infinity;
   if(mode==='animals')void tracks.get(animal)?.then(data=>{buffer=data});
   setLabel('8');setNote('Get set');
   handle=window.setInterval(()=>{
     const elapsed=performance.now()-start;
     if(document.hidden||path!==location.pathname+location.search)return cancel();
     if(!polling&&elapsed>=next){
       next=elapsed+850;polling=true;
       void check().then(ok=>{ready=ok;checked=performance.now()}).catch(()=>{ready=false}).finally(()=>{polling=false});
     }
     const tick=countdownTick(elapsed,ready&&performance.now()-checked<1800);
     if(typeof tick==='number'){setLabel(String(tick));return;}
     if(tick==='hold'){setLabel('Wait');setNote('Check cameras');return;}
     clearInterval(handle);
     if(tick==='expired'){setLabel('Check');setNote('No cue · cameras unconfirmed');}
     else{
       const call=mode==='animals'&&play(animal,buffer,true);
       setLabel('0');setNote(mode==='screen'?'Time':call?animal:'Sound unavailable');
     }
     closing=window.setTimeout(cancel,tick==='expired'?4800:2450);
   },50);
  }
  announce=start;
  document.addEventListener('visibilitychange',cancel);
  window.addEventListener('pagehide',cancel);
  return ()=>{cancel();if(announce===start)announce=undefined;document.removeEventListener('visibilitychange',cancel);window.removeEventListener('pagehide',cancel)};
 },[]);
 if(!label)return null;
 return <button type="button" aria-label="Dismiss countdown" onClick={cancelCountdown}
  style={{position:'fixed',zIndex:99999,bottom:'max(16px,env(safe-area-inset-bottom))',right:12,background:'#102928',border:'2px solid #cbf689',borderRadius:16,boxShadow:'0 4px 24px #001a',padding:'10px 16px',color:'white',width:'auto',minWidth:118,textAlign:'center',font:'600 13px/1.3 system-ui',display:'block'}}>
   <span style={{display:'block'}}>COUNTDOWN ×</span>
   <span role="timer" style={{display:'block',fontSize:label.length===1?'clamp(52px,10vh,90px)':32,color:'#cbf689',fontWeight:900,lineHeight:1.1}}>{label}</span>
   {note}
 </button>
}
