import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {Bluetooth,Camera,CheckCircle,Radio,Square,Video} from 'lucide-react';
import {useAuth} from './context/AuthContext';
import {useLocation} from 'react-router-dom';
import {BluetoothSlots,DjiConnection,bluetoothApi,bluetoothProblem,canStart,canTag,freshDji,highlightEligible,startBlocker,type Slot,type DjiStatus,type DjiMarker,type HighlightResult} from './djiBluetooth';
export * from './djiBluetooth';

export type Opening={nearTeam:1|2,near:(string|null)[],far:(string|null)[],version:number,confirmedAt:string};
export type LiveGame={sgid:number,number:number,team1:string[],team2:string[],opening:Opening|null,startedat:string|null};
export type LiveMeta={eventId:number,gameNumber:number,opening:Opening,cameraStartedAt:number,cameraName?:string,cameraId?:string};
export type LiveReply={now:number,eventStatus:string,game:LiveGame|null,ack:string|null};
export function isConfirmed(game:LiveGame|null):game is LiveGame & {opening:Opening}{
 return !!game&&!!game.opening?.confirmedAt&&!!game.startedat;
}

type Pair={event:number,token:string,device:string};
function read(key:string){try{return sessionStorage.getItem(key)||''}catch{return ''}}
function remember(key:string,value:string){try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{}}
function slotKey(key:string,slot:Slot){return 'barn-dji-'+key+(slot===1?'':':2')}
function nativePair(event:number,slot:Slot):Pair|null{if(!Number.isSafeInteger(event)||event<1||event>2147483647)return null;try{const old=JSON.parse(read(slotKey('pair:'+event,slot))||'null') as Pair|null;return {event,token:'native',device:old&&/^[a-f0-9]{32}$/i.test(old.device)?old.device:uid()};}catch{return {event,token:'native',device:uid()}}}
type Take={id:string,game:LiveGame,startedAt:number,requested:number,confirmed:boolean};
type Ack={id:string,sgid:number,startedAt:number,status:'recording'|'local'|'error'};
type Receipt={marker:string,status:HighlightResult};
type DjiReply=LiveReply & {error?:string,primary?:boolean,dji?:{markers:DjiMarker[],accepted:string[],unavailable?:boolean}};
const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
const fmt=(ms:number)=>{const s=Math.max(0,Math.floor(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const message=(e:unknown)=>e instanceof Error?e.message:'Camera connection interrupted.';
// Only event-scoped scorebook IDs are exposed to the start/sync UI.
const localCameras=new Map<Slot,Pair>();
export function getLocalDjiDevices(eventId:number|string):string[]{
 return [...localCameras.values()].filter(p=>p.event===Number(eventId)).map(p=>p.device);
}
type Setup={event?:number,link?:string,angle?:string,slot?:Slot,add?:boolean,device?:string};
type Indicator={name:string,label:string,occupied:boolean,device?:string};
type CameraProps={visible:boolean,close:()=>void,slot:Slot,devices:BluetoothSlots,setup?:Setup,
 tabs:ReactNode,otherName?:string,reportStatus:(slot:Slot,status:Indicator)=>void};
function DjiCamera({visible,close,slot,devices,setup,tabs,otherName,reportStatus}:CameraProps){
 const key=(name:string)=>slotKey(name,slot);
 const [registered,setRegistered]=useState(()=>!!devices.get(slot));
 const defaultName=slot===1?'Baseline':'Sideline';
 function rename(value:string){
  const trimmed=value.trim()||defaultName;
  const unique=trimmed.toLowerCase()===otherName?.toLowerCase()?trimmed.slice(0,32)+' · DJI '+slot:trimmed;
  setName(unique===trimmed?value:unique);nameRef.current=unique;
  try{localStorage.setItem(key('name'),nameRef.current)}catch{}
 }
 const {apiFetch}=useAuth();
 const autoIntent=useRef(false);
 // Keep the original attempt in seen. Retry requires a deliberate tap, a
 // fresh idle status and another server response for this same active game.
 const failedGame=useRef<number|null>(null),retry=useRef<number|null>(null);
 const [pair,setPair]=useState<Pair|null>(null),[link,setLink]=useState(''),[supported,setSupported]=useState(false),
 [status,setStatus]=useState<DjiStatus|null>(null),[connected,setConnected]=useState(false),[working,setWorking]=useState(false),
 [enabled,setEnabled]=useState(false),[scorebook,setScorebook]=useState(false),[game,setGame]=useState<LiveGame|null>(null),
 [info,setInfo]=useState('Turn on the DJI and connect with Bluetooth.'),[problem,setProblem]=useState(''),[name,setName]=useState(defaultName),
 [code,setCode]=useState(''),[clock,setClock]=useState(0),[primary,setPrimary]=useState(false),[archived,setArchived]=useState(false),
 [markCounts,setMarkCounts]=useState({sent:0,missed:0,uncertain:0}),[recent,setRecent]=useState<string[]>([]),[testOwned,setTestOwned]=useState(false);
 const engine=useRef<DjiConnection|null>(null),state=useRef<DjiStatus|null>(null),pairRef=useRef<Pair|null>(null),active=useRef<Take|null>(null),
 seen=useRef(new Set<number>()),acks=useRef<Ack[]>([]),receipts=useRef<Receipt[]>([]),handled=useRef<Record<string,HighlightResult>>({}),
 armed=useRef(false),busy=useRef(false),latest=useRef<LiveGame|null>(null),contact=useRef(0),offset=useRef(0),nameRef=useRef(defaultName),
 mounted=useRef(true),wake=useRef<WakeLockSentinel|null>(null),testOwn=useRef(false),pairEnded=useRef(false);
 const now=()=>Date.now()+offset.current;
 const quality=()=>{const s=state.current;return s?['DJI · '+s.resolution+(s.fps?' / '+s.fps+'fps':''),s.battery===null?'Battery unknown':(s.battery<=20?'LOW ':'')+s.battery+'% battery',s.capacity===null?'Storage unknown':(s.capacity/1024).toFixed(1)+' GB free'].join(' · ').slice(0,100):'DJI · Bluetooth'};
 function syncCounts(){const rows=Object.values(handled.current);setMarkCounts({sent:rows.filter(s=>s==='sent').length,missed:rows.filter(s=>s==='missed').length,uncertain:rows.filter(s=>s==='uncertain').length})}
 function saveLocal(){
  const p=pairRef.current;if(!p)return;
  try{sessionStorage.setItem('barn-dji-session:'+p.event+':'+p.device,JSON.stringify({active:active.current,seen:[...seen.current],failedGame:failedGame.current,acks:acks.current,receipts:receipts.current,handled:handled.current}))}catch{}
 }
 function setArmed(on:boolean){armed.current=on;setEnabled(on)}
 function setBusy(on:boolean){busy.current=on;setWorking(on)}
 function applyPair(p:Pair){
  if(pairRef.current?.event===p.event&&pairRef.current?.token===p.token)return;
  if(busy.current||active.current||testOwn.current||state.current?.recording){setProblem('Stop the current recording before changing the event.');return}
  contact.current=0;pairRef.current=p;autoIntent.current=true;remember(key('event'),String(p.event));remember(key('pair:'+p.event),JSON.stringify(p));
  
  try{const old=JSON.parse(sessionStorage.getItem('barn-dji-session:'+p.event+':'+p.device)||'{}');active.current=old.active||null;failedGame.current=old.failedGame??null;retry.current=null;seen.current=new Set(old.seen||[]);acks.current=old.acks||[];receipts.current=old.receipts||[];handled.current=old.handled||{}}catch{active.current=null;failedGame.current=null;retry.current=null;seen.current=new Set();acks.current=[];receipts.current=[];handled.current={}}
  latest.current=null;setGame(null);pairEnded.current=false;setArmed(false);setScorebook(false);setArchived(false);setPair(p);setProblem('');syncCounts();setInfo(active.current?'Previous recording was interrupted. Reconnect and verify the DJI before resuming.':'Session linked. Connect the DJI; automatic recording arms when ready.');
 }
 function report(t:Take,status:Ack['status']){acks.current=acks.current.filter(a=>a.id!==t.id);acks.current.push({id:t.id,sgid:t.game.sgid,startedAt:t.startedAt,status});saveLocal()}
 function finishLocally(t:Take){active.current=null;report(t,t.confirmed?'local':'error');setInfo(t.confirmed?'DJI stopped. Footage remains on the camera; transfer it later.':'Recording was not confirmed. Check the DJI.');}
 function confirmStart(t:Take){
  if(t.confirmed)return;
  failedGame.current=null;retry.current=null;t.confirmed=true;
  // Match the first observed recording status to the server clock. The camera
  // reports seconds, so this is an approximate recording offset, not frame sync.
  const s=state.current;
  if(s)t.startedAt=Math.round(Math.max(t.requested-1500,Math.min(t.requested+2500,s.at+offset.current-s.seconds*1000)));
  active.current=t;report(t,'recording');setProblem('');setInfo('Recording Game '+t.game.number);
 }
 function receipt(m:DjiMarker,value:HighlightResult){
  handled.current[m.marker]=value;receipts.current=receipts.current.filter(h=>h.marker!==m.marker);receipts.current.push({marker:m.marker,status:value});saveLocal();syncCounts();
 }
 async function deliverHighlights(markers:DjiMarker[],t:Take){
  // Never mark a later instant as if it were an old event. The exact original
  // time remains in BARn Boys, even when the native mark cannot be delivered.
  for(const m of markers.slice(0,40)){
   if(handled.current[m.marker])continue;
   if(!highlightEligible(m,t.game.sgid,t.startedAt,now())||!canTag(state.current)){
    receipt(m,'missed');setRecent(r=>[(m.player||'All players')+' · '+m.kind+' · native mark missed',...r].slice(0,6));continue;
   }
   // Save uncertainty before writing: if the tab closes immediately after a
   // write we cannot tell whether it happened, so don't blindly send twice.
   receipt(m,'uncertain');
   try{await engine.current!.highlight();receipt(m,'sent');setRecent(r=>[fmt(m.tapped-t.startedAt)+' · '+(m.player||'All players')+' · '+m.kind+' · sent',...r].slice(0,6))}
   catch{setRecent(r=>[(m.player||'All players')+' · '+m.kind+' · delivery uncertain',...r].slice(0,6))}
  }
 }
 async function stopTake(reason:string){
  const t=active.current;if(!t||busy.current)return;
  const s=state.current;setInfo(reason);
  if(!engine.current?.connected||!freshDji(s)){setProblem('DJI stop not confirmed. Reconnect the Android tablet or stop recording on the camera.');return}
  setBusy(true);
  try{
   if(s?.recording){if(!t.confirmed)confirmStart(t);await engine.current.setRecording(false)}
   else if(s?.mode!==1||![0,1].includes(s.state)||(s.power!==null&&s.power!==0))throw Error('Camera is not reporting idle Video mode.');
   finishLocally(t);setProblem('');
  }catch(e){setProblem(message(e));setInfo('Stop not confirmed—check the recording light.')}
  finally{setBusy(false)}
 }
 async function startTake(g:LiveGame){
  const requestedRetry=retry.current===g.sgid&&failedGame.current===g.sgid;
  if(!isConfirmed(g)||active.current||busy.current||(seen.current.has(g.sgid)&&!requestedRetry)||!engine.current?.connected||!canStart(state.current))return;
  failedGame.current=null;retry.current=null;
  setBusy(true);const requested=Math.round(now()),t:Take={id:uid(),game:g,requested,startedAt:requested,confirmed:false};
  active.current=t;seen.current.add(g.sgid);saveLocal();setInfo('Starting DJI recording…');setProblem('');
  try{await engine.current.setRecording(true);confirmStart(t)}
  catch(e){setProblem(message(e));setInfo('Start not confirmed. Checking DJI status, without repeating the command.')}
  finally{setBusy(false)}
 }
 useEffect(()=>{
  mounted.current=true;setSupported(!!bluetoothApi());const p=nativePair(Number(read(key('event'))),slot);
  if(p)applyPair(p);
  try{nameRef.current=localStorage.getItem(key('name'))||defaultName;setName(nameRef.current)}catch{}
  const tick=setInterval(()=>{setClock(Date.now());setConnected(!!engine.current?.connected&&freshDji(state.current));if(Date.now()-contact.current>12000)setScorebook(false);

  },400);
  function visible(){if(document.visibilityState==='visible'&&engine.current?.connected&&(!wake.current||wake.current.released)&&navigator.wakeLock)void navigator.wakeLock.request('screen').then(v=>wake.current=v).catch(()=>{})}
  document.addEventListener('visibilitychange',visible);
  return()=>{mounted.current=false;clearInterval(tick);document.removeEventListener('visibilitychange',visible);engine.current?.disconnect();engine.current=null;void wake.current?.release().catch(()=>{})};
 },[]);
 useEffect(()=>{
  if(!setup)return;
  let event=setup.event;
  if(!event&&setup.link)try{event=Number(new URL(setup.link).searchParams.get('event'))}catch{}
  const p=nativePair(Number(event),slot);
  if(!p)return;
  if(pairRef.current&&pairRef.current.event!==p.event&&devices.get(slot)&&!active.current&&!busy.current&&
    !window.confirm('Move '+nameRef.current+' to event '+p.event+'?'))return;
  if(!devices.get(slot)&&!busy.current)rename(setup.angle?.slice(0,40)||nameRef.current);
  applyPair(p);
 },[setup]);
 function remove(){
  if(active.current||busy.current||testOwn.current||state.current?.recording)return;
  if(registered&&!window.confirm('Disconnect '+nameRef.current+'? The other cameras will stay connected.'))return;
  const current=pairRef.current;
  if(current&&registered&&engine.current?.connected){
   void apiFetch('/api/games/'+current.event+'/vision/dji-device',{method:'POST',
    body:JSON.stringify({device:current.device,dji:true,name:nameRef.current,state:'offline'})}).catch(()=>{});
  }
  autoIntent.current=false;setArmed(false);engine.current?.disconnect();engine.current=null;
  void wake.current?.release().catch(()=>{});wake.current=null;
  devices.release(slot);remember(key('ble'),'');remember(key('event'),'');remember(key('last-link'),'');
  setRegistered(false);setConnected(false);setScorebook(false);setArchived(false);setGame(null);
  pairRef.current=null;setPair(null);latest.current=null;retry.current=null;failedGame.current=null;
  setProblem('');setInfo('Camera removed. Select Add camera to set up this angle again.');close();
 }
 async function connect(){
  if(busy.current)return;setBusy(true);setProblem('');
  // Use a single verification code for this handshake; the camera displays it.
  const verification=1000+crypto.getRandomValues(new Uint16Array(1))[0]%9000;setCode(String(verification));
  const d=new DjiConnection(s=>{state.current=s;setStatus(s)},setInfo,()=>{setConnected(false);setArmed(false);setProblem('Bluetooth disconnected. Reconnect to the DJI. If it was recording, check its recording light.');});engine.current?.disconnect();engine.current=d;
  const previous=devices.get(slot);
  try{
   await d.connect(verification,true,id=>devices.validate(slot,id));
   if(!mounted.current){d.disconnect();return}
   remember(key('ble'),devices.get(slot)!);setRegistered(true);setConnected(true);setCode('');setInfo('DJI connected. '+(pairRef.current?'Automatic recording will arm when session and camera are ready.':'Run the start / highlight / stop test.'));
   if(navigator.wakeLock&&(!wake.current||wake.current.released))wake.current=await navigator.wakeLock.request('screen').catch(()=>null);
  }catch(e){if(!previous)devices.release(slot);setProblem(bluetoothProblem(e));setConnected(false);setCode('')}
  finally{setBusy(false)}
 }
 useEffect(()=>{
  if(!pair||!registered)return;let stopped=false,reportedOffline=true,job:ReturnType<typeof setTimeout>;
  async function poll(){
   if(stopped)return;
   const before=Date.now(),s=state.current,t=active.current,ack=acks.current[0],batch=receipts.current.slice(0,20),online=!!engine.current?.connected&&freshDji(s);
   // Do not resurrect an offline slot after a reload or after the host
   // removed it. Keep sending outstanding receipts and live-take updates.
   if(!online&&reportedOffline&&!t&&!ack&&!batch.length){job=setTimeout(poll,750);return}
   const phase=online?(s!.recording&&t?.confirmed?'recording':s!.recording||failedGame.current!==null?'error':!t&&!testOwn.current&&armed.current&&canStart(s)&&Date.now()-contact.current<=12000?'ready':'waiting'):'offline';
   try{
    const data=await apiFetch<DjiReply>('/api/games/'+pair!.event+'/vision/dji-device',{method:'POST',cache:'no-store',body:JSON.stringify({device:pair!.device,dji:true,name:nameRef.current,state:phase,label:quality(),detail:phase==='recording'?'DJI recording · '+Object.values(handled.current).filter(v=>v==='sent').length+' highlight commands sent':phase==='ready'?'DJI ready · recording to camera storage':phase==='error'?(s?.recording?'Camera recording outside confirmed game':'Open DJI controls to retry this game.'):phase==='offline'?'DJI Bluetooth disconnected':'Connect and enable automatic recording',sgid:t?.game.sgid??null,startedAt:t?.startedAt??null,...(ack?{clip:ack}:{}),highlights:batch}),signal:AbortSignal.timeout(6500)});
    if(stopped||!mounted.current||pairRef.current!==pair)return;
    reportedOffline=!online;
    const received=Date.now();if(received-before<2000)offset.current=data.now-(before+received)/2;contact.current=received;setScorebook(true);setPrimary(data.primary===true);
    if(ack&&data.ack===ack.id+':'+ack.status)acks.current=acks.current.filter(a=>a!==ack);
    if(data.dji?.accepted?.length){const done=new Set(data.dji.accepted);receipts.current=receipts.current.filter(h=>!done.has(h.marker))}
    if(!isConfirmed(data.game)||data.eventStatus==='completed'||data.game?.sgid!==failedGame.current){
     failedGame.current=null;retry.current=null;
    }
    saveLocal();latest.current=data.game;setGame(data.game);setArchived(data.eventStatus==='completed');
    if(data.eventStatus==='completed'){autoIntent.current=false;setArmed(false)}
    else if(autoIntent.current&&!testOwn.current&&!busy.current&&online&&canStart(state.current)&&!armed.current)setArmed(true);
    if(data.dji?.unavailable)setProblem('Court-action delivery temporarily unavailable. Timestamped actions are still saved in the scorebook.');
    const take=active.current;
    if(take&&!busy.current){
     const live=engine.current?.connected&&freshDji(state.current);
     if(live&&state.current?.recording&&!take.confirmed)confirmStart(take);
     if(live&&canTag(state.current)&&take.confirmed&&data.dji?.markers?.length)await deliverHighlights(data.dji.markers,take);
     if(!data.game||data.game.sgid!==take.game.sgid||data.eventStatus==='completed')await stopTake('Game ended. Stopping DJI.');
     else if(live&&!state.current?.recording&&state.current?.mode===1&&[0,1].includes(state.current.state)&&(state.current.power===null||state.current.power===0)&&(take.confirmed||now()-take.requested>10000)){
      failedGame.current=take.game.sgid;
      finishLocally(take);
      setProblem(take.confirmed?'DJI stopped during this game. Verify the recorded clip.':'DJI reports idle after the start attempt. Check its screen and storage, then retry this game.');
     }
    }else if(!take&&armed.current&&!busy.current&&!testOwn.current&&data.eventStatus!=='completed'&&isConfirmed(data.game)&&online&&canStart(state.current))await startTake(data.game);
    retry.current=null;
   }catch(e){if(!stopped){retry.current=null;setScorebook(false);setInfo(active.current?'Scorebook offline. Check recording and use Stop on this tablet if needed.':message(e))}}
   finally{if(!stopped)job=setTimeout(poll,750);}
  }
  void poll();return()=>{stopped=true;clearTimeout(job)};
 },[pair,registered,apiFetch]);
 async function testRecord(on:boolean){
  if(busy.current||!engine.current?.connected||active.current)return;
  if(on&&(testOwn.current||!canStart(state.current)||(pairRef.current&&(!scorebook||latest.current))))return;
  if(!on&&!testOwn.current)return;
  setBusy(true);setProblem('');
  try{
   if(on){testOwn.current=true;setTestOwned(true);await engine.current.setRecording(true);setInfo('Test recording confirmed. Tap Add test highlight.')}
   else{await engine.current.setRecording(false);testOwn.current=false;setTestOwned(false);setInfo('DJI confirmed stopped. Check the recorded clip and its highlight on the camera.')}
  }catch(e){setProblem(message(e));}
  finally{setBusy(false)}
 }
 const online=connected&&freshDji(status,clock||Date.now()),recording=online&&!!status?.recording;
 const label=recording?(active.current?.confirmed?'Recording':testOwned?'Test recording':'Check DJI'):working?'Connecting…':!online?registered?'Offline':'Not paired':
  failedGame.current!==null?'Retry needed':enabled&&scorebook&&canStart(status)&&!active.current&&!archived?'Ready':'Connected';
 const occupied=registered||working;
 useEffect(()=>{
  if(pair&&registered&&online&&autoIntent.current&&!testOwned&&!archived)localCameras.set(slot,pair);
  return()=>{if(localCameras.get(slot)===pair)localCameras.delete(slot)};
 },[slot,pair,registered,online,enabled,testOwned,archived]);
 useEffect(()=>{reportStatus(slot,{name:name.trim()||defaultName,label,occupied,device:pair?.device})},[slot,name,label,occupied,reportStatus,pair]);
 return <div className="dji-native" style={{display:visible?'block':'none'}}>
  <header><strong><Camera size={22}/> Court Setup</strong><button className="btn btn-secondary" onClick={close}>Minimize</button></header>
  {tabs}
  <section className="heading"><div><small>{pair?'EVENT '+pair.event:'DJI BLUETOOTH SETUP'}</small><h1>DJI {slot} · {name.trim()||defaultName}</h1></div><span className={'signal '+(online?'on':'')}><Bluetooth size={18}/>{label}</span></section>
  {!supported&&<p role="alert" className="alert">Open BARn Boys in Chrome on a Bluetooth-capable Android tablet. Safari and browsers without Web Bluetooth cannot control the DJI.</p>}
  {problem&&<p role="alert" className="alert">{problem}</p>}
  <section className="framing"><label>Camera angle<input maxLength={40} value={name} disabled={!!active.current||working} onChange={e=>rename(e.target.value)} onBlur={()=>rename(name.trim()||defaultName)}/></label>
   {!online&&<p>Turn on the Action 5 Pro. Pick {slot===2?'the second DJI':'your DJI'} in Bluetooth. Check the code on its screen.</p>}
   <div className="meter"><div><small>DJI STATUS</small><strong className={recording?'rec':''}>{recording?'Recording':online?'Connected':'Not connected'}</strong></div><b>{recording?fmt(status!.seconds*1000):'0:00'}</b></div>
   {status&&<>{status.battery!==null&&status.battery<=20&&<p className="alert" role="alert">Low DJI battery. Connect continuous power before the next game.</p>}{status.capacity!==null&&status.capacity<1024&&<p className="alert" role="alert">Check free space on the DJI. The SD card reports {status.capacity} MB free. Internal storage may still be available.</p>}<div className="vision-line"><b>{status.resolution}{status.fps?' · '+status.fps+' FPS':''}</b><b>{status.battery===null?'Battery —':status.battery+'% battery'}</b></div><small>{status.capacity===null?'Storage unknown':(status.capacity/1024).toFixed(1)+' GB free on SD'} · {status.mode===1?'Video mode':'Set normal Video mode on the camera'}</small></>}
   {!online&&<button className="primary" disabled={!supported||working} onClick={()=>void connect()}><Bluetooth size={21}/>{working?'Connecting…':registered?'Reconnect DJI':problem?'Try again':'Connect DJI '+slot}</button>}
   {code&&<p>Confirm pairing code <strong>{code}</strong> on the DJI screen.</p>}
   <p role="status">{info}</p>
   {online&&!recording&&startBlocker(status)&&<p className="alert" role="alert">{startBlocker(status)}</p>}
   {recording&&!active.current&&!testOwned&&<p className="alert" role="alert">DJI is already recording outside this session. Check its screen and stop it manually before the next game.</p>}
  </section>
  {(!pair||testOwned||(!game&&scorebook&&!archived&&!active.current))&&<section className="framing"><h2>Test camera control</h2><p>These buttons only control the DJI; they never create or score a BARn game.</p><button className="primary" disabled={!online||working||recording||testOwned||!canStart(status)} onClick={()=>void testRecord(true)}><Video size={20}/>Start test recording</button>
   <button className="optional" disabled={!online||working||!recording||!testOwned} onClick={async()=>{try{await engine.current!.highlight();setInfo('Highlight command sent. Verify the highlight on the DJI playback screen.')}catch(e){setProblem(message(e))}}}>Add test highlight</button>
   <button className="primary stop" disabled={!online||working||!testOwned} onClick={()=>void testRecord(false)}><Square size={20}/>Stop test recording</button>
  </section>}
  {!pair&&<section className="framing"><h2>Link a BARn session</h2><p>In Court Setup, choose your session and open DJI controls. You can also paste a private camera link for that session.</p><input value={link} onChange={e=>setLink(e.target.value)} type="url" placeholder="Paste private camera pairing link" autoComplete="off"/><button className="primary" disabled={!link.trim()||working||recording||testOwned} onClick={()=>{try{const url=new URL(link.trim());if(url.origin!=='https://barn-court-cam.feynylon16.chatgpt.site')throw Error('Use the existing BARn Vision camera link.');const p=nativePair(Number(url.searchParams.get('event')),slot);if(!p)throw Error('The link is missing its event.');applyPair(p);setLink('')}catch(e){setProblem(message(e))}}}>Link session</button></section>}
  {pair&&<section className="framing"><div className="vision-line"><h2>Automatic game recording</h2><span className={'signal '+(scorebook?'on':'')}><Radio size={16}/>{scorebook?'Scorebook online':'Scorebook offline'}</span></div>
   <small>{primary?'Main video clock · ':''}{archived?'Session ended':testOwned?'Stop test recording before starting play':enabled?'Starts when positions are confirmed. Stops at game end.':'Waiting to arm'}</small>
   {!enabled&&<button className="primary" disabled={!online||!scorebook||archived||working||pairEnded.current||(!active.current&&!canStart(status))} onClick={()=>{autoIntent.current=true;setArmed(true);setInfo('Automatic recording enabled. Start and end games normally from Gameday.')}}><CheckCircle size={20}/>Enable automatic recording</button>}
   {enabled&&!active.current&&<button className="optional" onClick={()=>{autoIntent.current=false;setArmed(false);setInfo('Automatic recording paused.')}}>Pause automatic recording</button>}
   {isConfirmed(game)&&failedGame.current===game.sgid&&!active.current&&<button className="primary" disabled={!online||!scorebook||archived||working||testOwned||!canStart(status)} onClick={()=>{
    if(active.current||busy.current||!canStart(state.current)||retry.current!==null||latest.current?.sgid!==game.sgid||failedGame.current!==game.sgid)return;
    autoIntent.current=true;setArmed(true);retry.current=game.sgid;setInfo('Checking this game before retrying…');
   }}><Video size={20}/>Retry DJI start for Game {game.number}</button>}
   {active.current&&<button className="primary stop"  disabled={!online||working} onClick={()=>void stopTake('Manual stop from this camera controller.')}><Square size={20}/>Stop recording on DJI</button>}
   {game&&<p><b>Game {game.number}</b> · {game.team1.join(' & ')} vs {game.team2.join(' & ')}{!game.opening?.confirmedAt&&' · Waiting for positions'}</p>}
   {active.current&&!online&&<p role="alert">Stop has not been confirmed. Reconnect or check the camera physically.</p>}
  </section>}
  {(registered||pair)&&!active.current&&!recording&&!testOwned&&!working&&<section className="framing">
   <button className="btn btn-secondary" onClick={remove}>{registered?'Disconnect this camera':'Cancel setup'}</button>
  </section>}
  {pair&&<section className="framing"><h2>Court action highlights</h2><div className="monitor-info"><div><b>{markCounts.sent}</b><span>Commands sent</span></div><div><b>{markCounts.missed}</b><span>Missed</span></div><div><b>{markCounts.uncertain}</b><span>Uncertain</span></div></div>
   {recent.map((v,i)=><small key={i}>{v}</small>)}<p>Each new court action during recording sends a DJI highlight command. Exact action times, players and categories remain in the scorebook. Native marks are not individually acknowledged; delayed commands are not sent at the wrong time.</p></section>}
  <section className="framing"><h2>Camera setup</h2><p>Turn wireless connection on. Set normal Video mode (4K or 1080p, 60 FPS), turn pre-record and loop recording off, and keep auto power-off disabled or at its longest setting. Keep DJI and the Android tablet powered, and BARn Boys open and awake in Chrome. Minimize this panel instead of opening a different tab.</p><p>Bluetooth controls recording and highlights only. Live DJI video and automatic file retrieval are not enabled. Footage stays on the DJI's SD card or internal storage.</p><button className="btn btn-secondary" onClick={close}>Minimize controls</button></section>
  <footer>BARn Vision · DJI hardware test required</footer>
 </div>
}


export function DjiControllerHost(){
 const {username}=useAuth();
 return username?<DjiControllerShell key={username}/>:null;
}
function DjiControllerShell(){
 // Hide the equipment panel over replays without tearing down Bluetooth.
 const {pathname}=useLocation();
 const reviewing=/^\/barn-vision\/?$/i.test(pathname);
 const slots=[1,2] as const;
 const [devices]=useState(()=>{
  const result=new BluetoothSlots();
  for(const slot of slots){const id=read(slotKey('ble',slot));if(id)try{result.validate(slot,id)}catch{}}
  return result;
 });
 const [opened,setOpened]=useState(false),[selected,setSelected]=useState<Slot>(1);
 const [created,setCreated]=useState(()=>slots.some(s=>!!(devices.get(s)||read(slotKey('event',s)))));
 const [requests,setRequests]=useState<Partial<Record<Slot,Setup>>>({});
 const [states,setStates]=useState<Partial<Record<Slot,Indicator>>>({});
 const reportStatus=useCallback((slot:Slot,value:Indicator)=>setStates(old=>({...old,[slot]:value})),[]);
 const [notice,setNotice]=useState('');
 function choose(slot:Slot,setup:Setup={}){
  setSelected(slot);setNotice('');setCreated(true);setOpened(true);
  setRequests(old=>({...old,[slot]:setup}));
 }
 useEffect(()=>{
  function handle(e:Event){
   const detail=(e as CustomEvent<Setup>).detail||{};
   const vacant=slots.find(slot=>!devices.get(slot)&&!states[slot]?.occupied);
   if(detail.add&&!vacant){
    setNotice('Both DJI slots are in use. Disconnect one before adding another.');setOpened(true);return;
   }
   const requested=detail.device?slots.find(slot=>states[slot]?.device===detail.device):undefined;
   if(detail.device&&!requested){
    setCreated(true);setOpened(true);setNotice('Use the tablet that paired this DJI, or add it as a new camera.');return;
   }
   const slot=detail.add?vacant!:(requested||detail.slot||slots.find(s=>devices.get(s))||1);
   choose(slot,detail);
  }
  window.addEventListener('barn-dji-setup',handle);
  return()=>window.removeEventListener('barn-dji-setup',handle);
 },[devices,states]);
 const tabs=<><div style={{display:'flex',gap:8,marginTop:12}}>
  {slots.map(slot=>{
   const current=states[slot],occupied=current?.occupied;
   return <button key={slot} type="button" aria-pressed={selected===slot} className={'btn '+(selected===slot?'btn-primary':'btn-secondary')}
    style={{flex:1,display:'block',minWidth:0,overflowWrap:'anywhere',whiteSpace:'normal'}}
    onClick={()=>choose(slot,{event:Number(read(slotKey('event',selected)))})}>
    {occupied||slot===selected?<><b>DJI {slot}{occupied?' · '+current.name:''}</b><br/>{current?.label||'Not paired'}</>:'+ Add DJI '+slot}
   </button>
  })}
 </div>{notice&&<p className="alert" role="alert">{notice}</p>}</>;
 const occupied=slots.filter(s=>states[s]?.occupied);
 const counts=(label:string)=>occupied.filter(s=>states[s]?.label===label).length;
 const summary=counts('Recording')?counts('Recording')+'/'+occupied.length+' recording':
  counts('Retry needed')?'Check camera':counts('Offline')?'Reconnect':counts('Ready')+'/'+occupied.length+' ready';
 return <>{created&&<><style>{`
.dji-native{position:fixed;z-index:1100;inset:10px 10px 10px auto;width:min(460px,calc(100vw - 20px));overflow:auto;background:#f4f7f1;color:#24372b;border:1px solid #b5c3b4;box-shadow:0 8px 40px #0004;border-radius:15px;padding:16px;box-sizing:border-box;font:inherit}.dji-native header,.dji-native .heading,.dji-native .meter,.dji-native .vision-line{display:flex;justify-content:space-between;align-items:center;gap:8px}.dji-native header strong,.dji-native button,.dji-native .signal{display:flex;align-items:center;gap:7px}.dji-native h1{font-size:1.5rem;line-height:1.2;margin:8px 0}.dji-native h2{font-size:1.02rem;margin:4px 0}.dji-native p{margin:8px 0;font-size:14px}.dji-native .framing{display:grid;gap:9px;border:1px solid #ccd6c9;border-radius:11px;margin-top:12px;padding:12px;background:#fff}.dji-native label{display:grid;gap:5px;font-size:13px;font-weight:700}.dji-native input{min-height:44px;width:100%;font:inherit;padding:8px;border:1px solid #b6c3b6;border-radius:7px}.dji-native button{font:inherit;font-weight:700;min-height:44px;justify-content:center;padding:9px 12px;border:1px solid #ced6cd;background:#fff;border-radius:8px;color:#244537;cursor:pointer}.dji-native h1,.dji-native strong{overflow-wrap:anywhere}.dji-native .heading>div{min-width:0}.dji-native button[aria-pressed=true],.dji-native button.primary{background:#244537;color:white;border-color:#244537}.dji-native button.stop{background:#963e29;border-color:#963e29;color:#fff}.dji-native button:disabled{opacity:.45;cursor:not-allowed}.dji-native .signal{font-size:12px;font-weight:700;color:#8b5f3a}.dji-native .signal.on{color:#21633e}.dji-native .alert{padding:10px;border-radius:8px;background:#fff0dd;color:#844b1d}.dji-native small{font-size:12px;line-height:1.4}.dji-native .meter strong{display:block;font-size:20px}.dji-native .rec{color:#a22d24}.dji-native .monitor-info{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.dji-native .monitor-info div{border-radius:8px;background:#e9f1e7;padding:7px;display:grid}.dji-native .monitor-info b{font-size:21px}.dji-native .monitor-info span{font-size:12px}.dji-native footer{font-size:12px;margin-top:12px}.dji-native-launch{position:fixed;z-index:1000;bottom:14px;right:10px;box-shadow:0 2px 12px #0003;min-height:44px;border-radius:30px;background:#244537;color:#fff;border:0;padding:0 16px;font-weight:700}
`}</style>{slots.map(slot=><DjiCamera key={slot} slot={slot} devices={devices} setup={requests[slot]} tabs={tabs}
 otherName={states[slot===1?2:1]?.occupied?states[slot===1?2:1]?.name:undefined}
 visible={!reviewing&&opened&&selected===slot} close={()=>setOpened(false)} reportStatus={reportStatus}/>) }{!reviewing&&!opened&&occupied.length>0&&<button type="button" className="dji-native-launch" onClick={()=>{if(!states[selected]?.occupied)setSelected(occupied[0]);setOpened(true)}}>DJI · {summary}</button>}</>}</>;
}
