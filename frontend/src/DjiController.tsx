import {useEffect,useRef,useState} from 'react';
import {Bluetooth,Camera,CheckCircle,Radio,Square,Video} from 'lucide-react';
import {useAuth} from './context/AuthContext';
// DJI R SDK framing and data fields, from DJI's Osmo-GPS-Controller-Demo:
// https://github.com/dji-sdk/Osmo-GPS-Controller-Demo/blob/main/docs/protocol.md
// https://github.com/dji-sdk/Osmo-GPS-Controller-Demo/blob/main/docs/protocol_data_segment.md
// The Action 5 Pro highlight behavior (QS short press while recording) is also
// documented by https://github.com/retweakeverything/osmo-action-remote/blob/main/docs/PROTOCOL.md.
export const DJI_ACTION5=0xff44;
export const DJI_SERVICE='0000fff0-0000-1000-8000-00805f9b34fb';
export const DJI_NOTIFY='0000fff4-0000-1000-8000-00805f9b34fb';
export const DJI_WRITE='0000fff5-0000-1000-8000-00805f9b34fb';
export const crc16=(b:Uint8Array)=>{let c=0x3aa3;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xa001:0)}return c&0xffff};
export const crc32=(b:Uint8Array)=>{let c=0x3aa3;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return c>>>0};
const dv=(b:Uint8Array)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
export type Frame={set:number,cmd:number,seq:number,response:boolean,payload:Uint8Array};
export function frame(set:number,cmd:number,payload:Uint8Array,seq:number,type=1){
 const b=new Uint8Array(18+payload.length),v=dv(b);
 if(b.length>1023)throw Error('Frame too long');
 b[0]=0xaa;v.setUint16(1,b.length,true);b[3]=type;v.setUint16(8,seq&0xffff,true);
 v.setUint16(10,crc16(b.subarray(0,10)),true);b[12]=set;b[13]=cmd;b.set(payload,14);
 v.setUint32(b.length-4,crc32(b.subarray(0,b.length-4)),true);return b;
}
export function parseFrame(b:Uint8Array):Frame|null{
 if(b.length<18||b[0]!==0xaa||(dv(b).getUint16(1,true)&1023)!==b.length||b[4]!==0)return null;
 if(dv(b).getUint16(10,true)!==crc16(b.subarray(0,10))||dv(b).getUint32(b.length-4,true)!==crc32(b.subarray(0,b.length-4)))return null;
 return {set:b[12],cmd:b[13],seq:dv(b).getUint16(8,true),response:!!(b[3]&32),payload:b.slice(14,-4)};
}
// BLE notifications may fragment frames or include unsolicited 0x55 telemetry.
// Validate every R SDK header and payload before trusting it.
export class FrameReader{
 private buffer=new Uint8Array(0);
 push(part:Uint8Array):Frame[]{
  const data=new Uint8Array(this.buffer.length+part.length);data.set(this.buffer);data.set(part,this.buffer.length);let i=0;const out:Frame[]=[];
  while(i<data.length){
   if(data[i]!==0xaa){i++;continue}
   if(data.length-i<12)break;
   const header=data.subarray(i,i+12),length=dv(header).getUint16(1,true)&1023;
   if(length<18||length>1023||dv(header).getUint16(10,true)!==crc16(header.subarray(0,10))){i++;continue}
   if(data.length-i<length)break;
   const msg=parseFrame(data.subarray(i,i+length));if(msg){out.push(msg);i+=length}else i++;
  }
  this.buffer=data.slice(i);if(this.buffer.length>1023)this.buffer=new Uint8Array(0);
  return out;
 }
}
export function pairingRequest(remoteId:number,code:number,verify=true){
 const p=new Uint8Array(33);dv(p).setUint32(0,remoteId,true);
 // Browsers do not expose their physical MAC. Empty optional MAC identity;
 // remoteId remains stable for this controller, and user approves pairing on camera.
 p[26]=verify?1:0;dv(p).setUint16(27,code,true);return p;
}
export function pairingResult(p:Uint8Array){if(p.length<29||p[26]!==2)return null;return {device:dv(p).getUint32(0,true),allowed:dv(p).getUint16(27,true)===0}}
export function pairingResponse(cameraId:number){const p=new Uint8Array(9);dv(p).setUint32(0,cameraId,true);return p}
export const subscribe=()=>new Uint8Array([3,20,0,0,0,0]);
export function recordPayload(cameraId:number,on:boolean){const p=new Uint8Array(9);dv(p).setUint32(0,cameraId,true);p[4]=on?0:1;return p}
export const highlightPayload=()=>new Uint8Array([2,1,0,0]);
export type DjiStatus={mode:number,state:number,recording:boolean,seconds:number,battery:number|null,capacity:number|null,resolution:string,fps:number|null,at:number,heat:number|null,power:number|null,loop:boolean};
const res:Record<number,string>={10:'1080p',16:'4K 16:9',45:'2.7K 16:9',66:'1080p vertical',67:'2.7K vertical',95:'2.7K 4:3',103:'4K 4:3',109:'4K vertical'};
const fps:Record<number,number>={1:24,2:25,3:30,4:48,5:50,6:60,10:100,7:120,19:200,8:240};
export function decodeStatus(p:Uint8Array,at=Date.now()):DjiStatus|null{
 if(p.length<7)return null;const v=dv(p);
 return {mode:p[0],state:p[1],recording:p[0]===1&&p[1]===3,seconds:v.getUint16(5,true),battery:p.length>37&&p[37]<=100?p[37]:null,capacity:p.length>=19?v.getUint32(15,true):null,resolution:res[p[2]]||'Resolution unknown',fps:fps[p[3]]??null,at,heat:p.length>30?p[30]:null,power:p.length>28?p[28]:null,loop:p.length>=37&&v.getUint16(35,true)!==0};
}
export const freshDji=(s:DjiStatus|null,now=Date.now())=>!!s&&now-s.at<3500;
// R SDK reports free space on the SD card only. A zero value cannot rule
// out internal storage. The camera must still confirm every recording.
export function startBlocker(s:DjiStatus|null,now=Date.now()){
 if(!s||!freshDji(s,now))return 'Waiting for fresh camera status. Wake the DJI and reconnect if necessary.';
 if(s.power!==null&&s.power!==0)return 'Wake the DJI before recording.';
 if(s.heat!==null&&s.heat>=2)return 'DJI temperature limit reached. Let the camera cool down.';
 if(s.mode!==1)return 'Choose regular Video mode on the DJI.';
 if(s.recording)return 'DJI is already recording.';
 if(s.state===2)return 'Exit playback on the DJI.';
 if(s.state===5||s.loop)return 'Turn off pre-record and loop recording on the DJI.';
 if(![0,1].includes(s.state))return 'Wait for idle Video mode on the DJI.';
 return '';
}
export const canStart=(s:DjiStatus|null,now=Date.now())=>!startBlocker(s,now);
export const canTag=(s:DjiStatus|null,now=Date.now())=>freshDji(s,now)&&!!s?.recording;
export type DjiMarker={marker:string,sgid:number,kind:string,player:string|null,tapped:number};
export type HighlightResult='sent'|'missed'|'uncertain';
export const highlightEligible=(m:DjiMarker,game:number,start:number,now:number)=>m.sgid===game&&m.tapped>=start&&m.tapped<=now+1000&&now-m.tapped<=8000;

// Minimal typed Web Bluetooth surface (the browser's standard API is not in lib.dom yet).
type Characteristic=EventTarget&{value?:DataView;properties?:{writeWithoutResponse?:boolean};startNotifications:()=>Promise<unknown>;writeValueWithoutResponse?:(v:BufferSource)=>Promise<void>;writeValueWithResponse?:(v:BufferSource)=>Promise<void>;writeValue?:(v:BufferSource)=>Promise<void>};
type Service={getCharacteristic:(id:string)=>Promise<Characteristic>};
type Server={connected:boolean;connect:()=>Promise<Server>;disconnect:()=>void;getPrimaryService:(id:string)=>Promise<Service>};
type Device=EventTarget&{name?:string;id:string;gatt?:Server};
export type BluetoothApi={requestDevice:(o:{acceptAllDevices:boolean;optionalServices:string[]})=>Promise<Device>};
export const bluetoothApi=()=>typeof navigator!=='undefined'?(navigator as Navigator&{bluetooth?:BluetoothApi}).bluetooth:undefined;
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const err=(e:unknown)=>e instanceof Error?e.message:'Bluetooth operation failed.';
export class DjiConnection{
 private device:Device|null=null;private tx:Characteristic|null=null;private rx:Characteristic|null=null;
 private frames=new FrameReader();private seq=1;private serial:Promise<unknown>=Promise.resolve();private paired=false;
 private remoteId:number;private cameraId=0;private generation=0;private pairReject:((e:Error)=>void)|null=null;private pending=new Map<number,{set:number,cmd:number,resolve:(p:Uint8Array)=>void}>();
 status:DjiStatus|null=null;name='DJI Action 5 Pro';
 constructor(private onStatus:(s:DjiStatus|null)=>void,private onInfo:(s:string)=>void,private onDisconnect:()=>void){
  let id:number=0;try{id=Number(localStorage.getItem('barn-dji-remote-id'))}catch{}
  if(!Number.isSafeInteger(id)||id<1||id>=0xffffffff){id=crypto.getRandomValues(new Uint32Array(1))[0]||1000;try{localStorage.setItem('barn-dji-remote-id',String(id))}catch{}}
  this.remoteId=id>>>0;
 }
 private next(){return this.seq++&0xffff}
 get connected(){return !!this.device?.gatt?.connected&&this.paired}
 private receive=(e:Event)=>{const value=(e.target as Characteristic).value;if(!value)return;for(const f of this.frames.push(new Uint8Array(value.buffer,value.byteOffset,value.byteLength)))void this.handle(f).catch(e=>this.onInfo(err(e)))};
 private lost=()=>{this.paired=false;this.cameraId=0;this.status=null;this.tx=null;this.generation++;this.pairReject?.(Error('Bluetooth disconnected.'));this.onStatus(null);this.onDisconnect()};
 private async send(bytes:Uint8Array){
  const tx=this.tx,gen=this.generation;if(!tx)throw Error('Connect to the DJI first.');
  const job=this.serial.catch(()=>{}).then(async()=>{
   if(!tx||this.tx!==tx||gen!==this.generation||!this.device?.gatt?.connected)throw Error('DJI disconnected.');
   // A 20-byte ATT payload is compatible with Android's minimum MTU.
   for(let off=0;off<bytes.length;off+=20){
    if(gen!==this.generation)throw Error('DJI disconnected.');
    const part=new Uint8Array(bytes.slice(off,off+20));
    if(tx.writeValueWithoutResponse&&tx.properties?.writeWithoutResponse!==false)await tx.writeValueWithoutResponse(part);
    else if(tx.writeValueWithResponse)await tx.writeValueWithResponse(part);
    else if(tx.writeValue)await tx.writeValue(part);else throw Error('Bluetooth write unavailable.');
   }
  });this.serial=job;return job;
 }
 private async handle(f:Frame){
  if(f.response){
   if(f.set===0&&f.cmd===0x19&&this.pairReject&&f.payload.length>=5&&f.payload[4]!==0){
    this.pairReject(Error('DJI declined pairing. Close other camera connections and confirm the code on the camera.'));return;
   }
   const p=this.pending.get(f.seq);if(p&&p.set===f.set&&p.cmd===f.cmd){this.pending.delete(f.seq);p.resolve(f.payload)}return}
  if(f.set===0&&f.cmd===0x19){
   const result=pairingResult(f.payload);if(!result)return;
   if(!result.allowed){this.pairReject?.(Error('Pairing was declined on the camera.'));this.disconnect();return}
   if(result.device!==DJI_ACTION5&&result.device!==0xff440000){this.pairReject?.(Error('Select the Osmo Action 5 Pro.'));this.disconnect();return}
   this.cameraId=result.device;
   await this.send(frame(0,0x19,pairingResponse(this.cameraId),f.seq,0x20));
   this.paired=true;await this.send(frame(0x1d,5,subscribe(),this.next(),0));
   this.onInfo('Pairing accepted. Waiting for camera status…');return;
  }
  if(f.set===0x1d&&f.cmd===2&&this.paired){
   const s=decodeStatus(f.payload);if(s){this.status=s;this.onStatus(s)}
  }
 }
 async connect(code:number,verify=true){
  const api=bluetoothApi();if(!api)throw Error('Use Chrome on the Android phone with Bluetooth enabled.');
  this.disconnect();
  // requestDevice must be called directly from the user's Connect button.
  const device=await api.requestDevice({acceptAllDevices:true,optionalServices:[DJI_SERVICE]});
  if(!device.gatt)throw Error('This device does not expose Bluetooth camera control.');
  this.device=device;this.name=device.name||'DJI Action 5 Pro';this.frames=new FrameReader();device.addEventListener('gattserverdisconnected',this.lost);
  try{
   const server=await device.gatt.connect();const service=await server.getPrimaryService(DJI_SERVICE);
   this.rx=await service.getCharacteristic(DJI_NOTIFY);this.tx=await service.getCharacteristic(DJI_WRITE);
   this.rx.addEventListener('characteristicvaluechanged',this.receive);await this.rx.startNotifications();
   this.onInfo(verify?'Confirm code '+String(code).padStart(4,'0')+' on the DJI camera.':'Waiting for DJI to reconnect; confirm on camera if prompted.');
   const ready=new Promise<void>((resolve,reject)=>{this.pairReject=reject;const until=Date.now()+35000;const poll=()=>{if(this.connected&&freshDji(this.status)){resolve();return}if(Date.now()>until){reject(Error('No camera status after pairing. Check camera power and wireless connection.'));return}if(this.device!==device){reject(Error('Pairing cancelled.'));return}setTimeout(poll,200)};poll()});
   // Attach rejection handler before sending in case camera rejects immediately.
   void ready.catch(()=>{});
   await this.send(frame(0,0x19,pairingRequest(this.remoteId,code,verify),this.next(),2));
   await ready;this.pairReject=null;
  }catch(e){this.disconnect();throw e}
 }
 async setRecording(on:boolean){
  const s=this.status;if(!this.connected||!freshDji(s))throw Error('Camera status stale; check the DJI Bluetooth link.');
  if(on&&s!.recording)return;
  if(!on&&!s!.recording){if(s!.mode===1&&[0,1].includes(s!.state)&&(s!.power===null||s!.power===0))return;throw Error('Cannot confirm the camera is stopped.')}
  if(on&&!canStart(s))throw Error(startBlocker(s));
  if(!on&&!canTag(s))throw Error('Recording status unavailable.');
  const seq=this.next(),sentAt=Date.now(),gen=this.generation;
  let response:Uint8Array|undefined;
  this.pending.set(seq,{set:0x1d,cmd:3,resolve:p=>{response=p}});
  try{
   await this.send(frame(0x1d,3,recordPayload(this.cameraId,on),seq,1));
   const deadline=Date.now()+6500;
   while(Date.now()<deadline){
    const status=this.status;
    if(gen!==this.generation||!this.connected)throw Error('Bluetooth disconnected before camera confirmed the command.');
    if(status&&status!==s&&freshDji(status)&&status.at>=sentAt&&status.recording===on&&(on||(status.mode===1&&[0,1].includes(status.state)&&(status.power===null||status.power===0))))return;
    if(response&&response.length&&response[0]!==0)throw Error('DJI rejected the '+(on?'start':'stop')+' command ('+response[0]+'). Check the camera screen and available storage.');
    await delay(150);
   }
   throw Error('No recording confirmation from DJI. Check its screen before retrying.');
  }finally{this.pending.delete(seq)}
 }
 async highlight(){
  if(!this.connected||!canTag(this.status))throw Error('DJI is not confirmed recording.');
  await this.send(frame(0,0x11,highlightPayload(),this.next(),0));
  // This command is not acknowledged by the camera; BLE write is the only confirmation.
 }
 disconnect(){
  this.paired=false;this.cameraId=0;this.status=null;this.generation++;this.pairReject=null;
  this.rx?.removeEventListener('characteristicvaluechanged',this.receive);
  const dev=this.device;this.device=null;this.rx=null;this.tx=null;this.pending.clear();
  if(dev){dev.removeEventListener('gattserverdisconnected',this.lost);if(dev.gatt?.connected)dev.gatt.disconnect()}
  this.onStatus(null);
 }
}

export type Opening={nearTeam:1|2,near:(string|null)[],far:(string|null)[],version:number,confirmedAt:string};
export type LiveGame={sgid:number,number:number,team1:string[],team2:string[],opening:Opening|null,startedat:string|null};
export type LiveMeta={eventId:number,gameNumber:number,opening:Opening,cameraStartedAt:number,cameraName?:string,cameraId?:string};
export type LiveReply={now:number,eventStatus:string,game:LiveGame|null,ack:string|null};
export function isConfirmed(game:LiveGame|null):game is LiveGame & {opening:Opening}{
 return !!game&&!!game.opening?.confirmedAt&&!!game.startedat;
}

type Pair={event:number,token:string,device:string};
function nativePair(event:number):Pair|null{if(!Number.isSafeInteger(event)||event<1||event>2147483647)return null;try{const old=JSON.parse(sessionStorage.getItem('barn-dji-pair:'+event)||'null') as Pair|null;return {event,token:'native',device:old&&/^[a-f0-9]{32}$/i.test(old.device)?old.device:uid()};}catch{return {event,token:'native',device:uid()}}}
type Take={id:string,game:LiveGame,startedAt:number,requested:number,confirmed:boolean};
type Ack={id:string,sgid:number,startedAt:number,status:'recording'|'local'|'error'};
type Receipt={marker:string,status:HighlightResult};
type DjiReply=LiveReply & {error?:string,primary?:boolean,dji?:{markers:DjiMarker[],accepted:string[],unavailable?:boolean}};
const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
const fmt=(ms:number)=>{const s=Math.max(0,Math.floor(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const message=(e:unknown)=>e instanceof Error?e.message:'Camera connection interrupted.';
function DjiCamera({visible,close}:{visible:boolean,close:()=>void}){
 const {apiFetch}=useAuth();
 const autoIntent=useRef(false);
 // Keep the original attempt in seen. Retry requires a deliberate tap, a
 // fresh idle status and another server response for this same active game.
 const failedGame=useRef<number|null>(null),retry=useRef<number|null>(null);
 const [pair,setPair]=useState<Pair|null>(null),[link,setLink]=useState(''),[supported,setSupported]=useState(false),
 [status,setStatus]=useState<DjiStatus|null>(null),[connected,setConnected]=useState(false),[working,setWorking]=useState(false),
 [enabled,setEnabled]=useState(false),[scorebook,setScorebook]=useState(false),[game,setGame]=useState<LiveGame|null>(null),
 [info,setInfo]=useState('Turn on the DJI and connect with Bluetooth.'),[problem,setProblem]=useState(''),[name,setName]=useState('DJI Action 5 Pro'),
 [code,setCode]=useState(''),[clock,setClock]=useState(0),[primary,setPrimary]=useState(false),[archived,setArchived]=useState(false),
 [markCounts,setMarkCounts]=useState({sent:0,missed:0,uncertain:0}),[recent,setRecent]=useState<string[]>([]),[testOwned,setTestOwned]=useState(false);
 const engine=useRef<DjiConnection|null>(null),state=useRef<DjiStatus|null>(null),pairRef=useRef<Pair|null>(null),active=useRef<Take|null>(null),
 seen=useRef(new Set<number>()),acks=useRef<Ack[]>([]),receipts=useRef<Receipt[]>([]),handled=useRef<Record<string,HighlightResult>>({}),
 armed=useRef(false),busy=useRef(false),latest=useRef<LiveGame|null>(null),contact=useRef(0),offset=useRef(0),nameRef=useRef('DJI Action 5 Pro'),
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
  if(active.current||testOwn.current||state.current?.recording){setProblem('Stop the current recording before changing the event.');return}
  pairRef.current=p;autoIntent.current=true;sessionStorage.setItem('barn-dji-event',String(p.event));sessionStorage.setItem('barn-dji-pair:'+p.event,JSON.stringify(p));
  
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
  mounted.current=true;setSupported(!!bluetoothApi());const stored=sessionStorage.getItem('barn-dji-last-link'),event=Number(sessionStorage.getItem('barn-dji-event'));const p=nativePair(event)||(stored?nativePair(Number(new URL(stored).searchParams.get('event'))):null);
  if(p)applyPair(p);
  
  try{nameRef.current=localStorage.getItem('barn-dji-name')||'DJI Action 5 Pro';setName(nameRef.current)}catch{}
  const tick=setInterval(()=>{setClock(Date.now());setConnected(!!engine.current?.connected&&freshDji(state.current));if(Date.now()-contact.current>12000)setScorebook(false);

  },400);
  function visible(){if(document.visibilityState==='visible'&&engine.current?.connected&&(!wake.current||wake.current.released)&&navigator.wakeLock)void navigator.wakeLock.request('screen').then(v=>wake.current=v).catch(()=>{})}
  document.addEventListener('visibilitychange',visible);
  return()=>{mounted.current=false;clearInterval(tick);document.removeEventListener('visibilitychange',visible);engine.current?.disconnect();engine.current=null;void wake.current?.release().catch(()=>{})};
 },[]);
 useEffect(()=>{
  function open(e:Event){const detail=(e as CustomEvent<{link?:string,event?:number}>).detail;let event=detail?.event;if(!event&&detail?.link)try{event=Number(new URL(detail.link).searchParams.get('event'))}catch{};const p=nativePair(Number(event));if(p)applyPair(p)}
  window.addEventListener('barn-dji-setup',open);return()=>window.removeEventListener('barn-dji-setup',open);
 },[]);
 async function connect(){
  if(busy.current)return;setBusy(true);setProblem('');
  // Use a single verification code for this handshake; the camera displays it.
  const verification=1000+crypto.getRandomValues(new Uint16Array(1))[0]%9000;setCode(String(verification));
  const d=new DjiConnection(s=>{state.current=s;setStatus(s)},setInfo,()=>{setConnected(false);setArmed(false);setProblem('Bluetooth disconnected. Reconnect to the DJI. If it was recording, check its recording light.');});engine.current?.disconnect();engine.current=d;
  try{await d.connect(verification);setConnected(true);setCode('');setInfo('DJI connected. '+(pairRef.current?'Automatic recording will arm when session and camera are ready.':'Run the start / highlight / stop test.'));
   if(navigator.wakeLock)wake.current=await navigator.wakeLock.request('screen').catch(()=>null);
  }catch(e){setProblem(message(e));setConnected(false);setCode('')}
  finally{setBusy(false)}
 }
 useEffect(()=>{
  if(!pair)return;let stopped=false,job:ReturnType<typeof setTimeout>;
  async function poll(){
   if(stopped)return;
   const before=Date.now(),s=state.current,t=active.current,ack=acks.current[0],batch=receipts.current.slice(0,20),online=!!engine.current?.connected&&freshDji(s);
   const phase=online?(s!.recording&&t?.confirmed?'recording':s!.recording||failedGame.current!==null?'error':!t&&!testOwn.current&&armed.current&&canStart(s)?'ready':'waiting'):engine.current?'offline':'waiting';
   try{
    const data=await apiFetch<DjiReply>('/api/games/'+pair!.event+'/vision/dji-device',{method:'POST',cache:'no-store',body:JSON.stringify({device:pair!.device,dji:true,name:nameRef.current,state:phase,label:quality(),detail:phase==='recording'?'DJI recording · '+Object.values(handled.current).filter(v=>v==='sent').length+' highlight commands sent':phase==='ready'?'DJI ready · recording to camera storage':phase==='error'?(s?.recording?'Camera recording outside confirmed game':'Open DJI controls to retry this game.'):phase==='offline'?'DJI Bluetooth disconnected':'Connect and enable automatic recording',sgid:t?.game.sgid??null,startedAt:t?.startedAt??null,...(ack?{clip:ack}:{}),highlights:batch}),signal:AbortSignal.timeout(6500)});
    if(stopped||!mounted.current||pairRef.current!==pair)return;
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
      failedGame.current=take.confirmed?null:take.game.sgid;
      finishLocally(take);
      setProblem(take.confirmed?'DJI stopped during this game. Verify the recorded clip.':'DJI reports idle after the start attempt. Check its screen and storage, then retry this game.');
     }
    }else if(!take&&armed.current&&!busy.current&&!testOwn.current&&data.eventStatus!=='completed'&&isConfirmed(data.game)&&online&&canStart(state.current))await startTake(data.game);
    retry.current=null;
   }catch(e){if(!stopped){retry.current=null;setScorebook(false);setInfo(active.current?'Scorebook offline. Check recording and use Stop on this tablet if needed.':message(e))}}
   finally{if(!stopped)job=setTimeout(poll,750);}
  }
  void poll();return()=>{stopped=true;clearTimeout(job)};
 },[pair,apiFetch]);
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
 const label=recording?'Recording':online?'Connected':working?'Connecting…':'Disconnected';
 return <div className="dji-native" style={{display:visible?'block':'none'}}>
  <header><strong><Camera size={22}/> BARn Vision</strong><button className="btn btn-secondary" onClick={close}>Minimize</button></header>
  <section className="heading"><div><small>{pair?'EVENT '+pair.event:'DJI BLUETOOTH SETUP'}</small><h1>DJI Action 5 Pro</h1></div><span className={'signal '+(online?'on':'')}><Bluetooth size={18}/>{label}</span></section>
  {!supported&&<p role="alert" className="alert">Open BARn Boys in Chrome on a Bluetooth-capable Android tablet. Safari and browsers without Web Bluetooth cannot control the DJI.</p>}
  {problem&&<p role="alert" className="alert">{problem}</p>}
  <section className="framing"><label>Camera name<input maxLength={40} value={name} disabled={!!active.current||working} onChange={e=>{setName(e.target.value);nameRef.current=e.target.value.trim()||'DJI Action 5 Pro';try{localStorage.setItem('barn-dji-name',nameRef.current)}catch{}}}/></label>
   <div className="meter"><div><small>DJI STATUS</small><strong className={recording?'rec':''}>{recording?'Recording':online?'Connected':'Not connected'}</strong></div><b>{recording?fmt(status!.seconds*1000):'0:00'}</b></div>
   {status&&<>{status.battery!==null&&status.battery<=20&&<p className="alert" role="alert">Low DJI battery. Connect continuous power before the next game.</p>}{status.capacity!==null&&status.capacity<1024&&<p className="alert" role="alert">Check free space on the DJI. The SD card reports {status.capacity} MB free. Internal storage may still be available.</p>}<div className="vision-line"><b>{status.resolution}{status.fps?' · '+status.fps+' FPS':''}</b><b>{status.battery===null?'Battery —':status.battery+'% battery'}</b></div><small>{status.capacity===null?'Storage unknown':(status.capacity/1024).toFixed(1)+' GB free on SD'} · {status.mode===1?'Video mode':'Set normal Video mode on the camera'}</small></>}
   {!online&&<button className="primary" disabled={!supported||working} onClick={()=>void connect()}><Bluetooth size={21}/>{working?'Connecting…':'Connect DJI'}</button>}
   {code&&<p>Confirm pairing code <strong>{code}</strong> on the DJI screen.</p>}
   <p role="status">{info}</p>
   {online&&!recording&&startBlocker(status)&&<p className="alert" role="alert">{startBlocker(status)}</p>}
   {recording&&!active.current&&!testOwned&&<p className="alert" role="alert">DJI is already recording outside this session. Check its screen and stop it manually before the next game.</p>}
  </section>
  {(!pair||testOwned||(!game&&scorebook&&!archived&&!active.current))&&<section className="framing"><h2>Test camera control</h2><p>These buttons only control the DJI; they never create or score a BARn game.</p><button className="primary" disabled={!online||working||recording||testOwned||!canStart(status)} onClick={()=>void testRecord(true)}><Video size={20}/>Start test recording</button>
   <button className="optional" disabled={!online||working||!recording||!testOwned} onClick={async()=>{try{await engine.current!.highlight();setInfo('Highlight command sent. Verify the highlight on the DJI playback screen.')}catch(e){setProblem(message(e))}}}>Add test highlight</button>
   <button className="primary stop" disabled={!online||working||!testOwned} onClick={()=>void testRecord(false)}><Square size={20}/>Stop test recording</button>
  </section>}
  {!pair&&<section className="framing"><h2>Link a BARn session</h2><p>From BARn Vision → Cameras, copy the current event pairing link and paste it here.</p><input value={link} onChange={e=>setLink(e.target.value)} type="url" placeholder="Paste private camera pairing link" autoComplete="off"/><button className="primary" disabled={!link.trim()||working||recording||testOwned} onClick={()=>{try{const url=new URL(link.trim());if(url.origin!=='https://barn-court-cam.feynylon16.chatgpt.site')throw Error('Use the existing BARn Vision camera link.');const p=nativePair(Number(url.searchParams.get('event')));if(!p)throw Error('The link is missing its event.');applyPair(p);setLink('')}catch(e){setProblem(message(e))}}}>Link session</button></section>}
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
  {pair&&!active.current&&!recording&&!testOwned&&!working&&<section className="framing"><button className="btn btn-secondary" onClick={()=>{autoIntent.current=false;setArmed(false);pairRef.current=null;setPair(null);setScorebook(false);setArchived(false);setGame(null);latest.current=null;retry.current=null;failedGame.current=null;try{sessionStorage.removeItem('barn-dji-last-link');sessionStorage.removeItem('barn-dji-event')}catch{};setInfo('Session unlinked. Test recording or link a different session.')}}>Unlink session / run camera test</button></section>}
  {pair&&<section className="framing"><h2>Court action highlights</h2><div className="monitor-info"><div><b>{markCounts.sent}</b><span>Commands sent</span></div><div><b>{markCounts.missed}</b><span>Missed</span></div><div><b>{markCounts.uncertain}</b><span>Uncertain</span></div></div>
   {recent.map((v,i)=><small key={i}>{v}</small>)}<p>Each new court action during recording sends a DJI highlight command. Exact action times, players and categories remain in the scorebook. Native marks are not individually acknowledged; delayed commands are not sent at the wrong time.</p></section>}
  <section className="framing"><h2>Camera setup</h2><p>Turn wireless connection on. Set normal Video mode (4K or 1080p, 60 FPS), turn pre-record and loop recording off, and keep auto power-off disabled or at its longest setting. Keep DJI and the Android tablet powered, and BARn Boys open and awake in Chrome. Minimize this panel instead of opening a different tab.</p><p>Bluetooth controls recording and highlights only. Live DJI video and automatic file retrieval are not enabled. Footage stays on the DJI's SD card or internal storage.</p><button className="btn btn-secondary" onClick={close}>Minimize and return to game</button></section>
  <footer>BARn Vision · DJI hardware test required</footer>
 </div>
}


export function DjiControllerHost(){
 const {username}=useAuth();
 return username?<DjiControllerShell key={username}/>:null;
}
function DjiControllerShell(){
 const [opened,setOpened]=useState(false),[created,setCreated]=useState(()=>{try{return !!(sessionStorage.getItem('barn-dji-event')||sessionStorage.getItem('barn-dji-last-link'))}catch{return false}});
 useEffect(()=>{function handle(e:Event){
  const detail=(e as CustomEvent<{link?:string,event?:number}>).detail;
  if(detail?.event)try{sessionStorage.setItem('barn-dji-event',String(detail.event))}catch{} else if(detail?.link)try{sessionStorage.setItem('barn-dji-last-link',detail.link)}catch{}
  setCreated(true);setOpened(true);
 }window.addEventListener('barn-dji-setup',handle);return()=>window.removeEventListener('barn-dji-setup',handle)},[]);
 return <>{created&&<><style>{`
.dji-native{position:fixed;z-index:1100;inset:10px 10px 10px auto;width:min(460px,calc(100vw - 20px));overflow:auto;background:#f4f7f1;color:#24372b;border:1px solid #b5c3b4;box-shadow:0 8px 40px #0004;border-radius:15px;padding:16px;box-sizing:border-box;font:inherit}.dji-native header,.dji-native .heading,.dji-native .meter,.dji-native .vision-line{display:flex;justify-content:space-between;align-items:center;gap:8px}.dji-native header strong,.dji-native button,.dji-native .signal{display:flex;align-items:center;gap:7px}.dji-native h1{font-size:1.5rem;line-height:1.2;margin:8px 0}.dji-native h2{font-size:1.02rem;margin:4px 0}.dji-native p{margin:8px 0;font-size:14px}.dji-native .framing{display:grid;gap:9px;border:1px solid #ccd6c9;border-radius:11px;margin-top:12px;padding:12px;background:#fff}.dji-native label{display:grid;gap:5px;font-size:13px;font-weight:700}.dji-native input{min-height:44px;width:100%;font:inherit;padding:8px;border:1px solid #b6c3b6;border-radius:7px}.dji-native button{font:inherit;font-weight:700;min-height:44px;justify-content:center;padding:9px 12px;border:1px solid #ced6cd;background:#fff;border-radius:8px;color:#244537;cursor:pointer}.dji-native button.primary{background:#244537;color:white;border-color:#244537}.dji-native button.stop{background:#963e29;border-color:#963e29;color:#fff}.dji-native button:disabled{opacity:.45;cursor:not-allowed}.dji-native .signal{font-size:12px;font-weight:700;color:#8b5f3a}.dji-native .signal.on{color:#21633e}.dji-native .alert{padding:10px;border-radius:8px;background:#fff0dd;color:#844b1d}.dji-native small{font-size:12px;line-height:1.4}.dji-native .meter strong{display:block;font-size:20px}.dji-native .rec{color:#a22d24}.dji-native .monitor-info{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.dji-native .monitor-info div{border-radius:8px;background:#e9f1e7;padding:7px;display:grid}.dji-native .monitor-info b{font-size:21px}.dji-native .monitor-info span{font-size:12px}.dji-native footer{font-size:12px;margin-top:12px}.dji-native-launch{position:fixed;z-index:1000;bottom:14px;right:10px;box-shadow:0 2px 12px #0003;min-height:44px;border-radius:30px;background:#244537;color:#fff;border:0;padding:0 16px;font-weight:700}
`}</style><DjiCamera visible={opened} close={()=>setOpened(false)}/>{!opened&&<button type="button" className="dji-native-launch" onClick={()=>setOpened(true)}>DJI camera</button>}</>}</>;
}
