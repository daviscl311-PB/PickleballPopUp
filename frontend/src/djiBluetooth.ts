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

// The DJI model code is shared across all Action 5 Pro cameras. Bluetooth
// device IDs are private to this origin and are never sent to the scorebook.
export type Slot=1|2;
export class BluetoothSlots {
 private devices=new Map<Slot,string>();
 validate(slot:Slot,id:string) {
  if(this.devices.get(slot===1?2:1)===id)throw Error('That camera is already paired. Pick the other DJI.');
  if(this.devices.has(slot)&&this.devices.get(slot)!==id)throw Error('Choose the original camera to reconnect, or remove this angle first.');
  this.devices.set(slot,id);
 }
 get(slot:Slot){return this.devices.get(slot)}
 release(slot:Slot){this.devices.delete(slot)}
}
export function bluetoothProblem(e:unknown){
 if(e instanceof Error){
  if(e.name==='NotFoundError')return 'No camera selected. Wake your DJI, then try again.';
  if(['NotAllowedError','SecurityError'].includes(e.name))return 'Allow Bluetooth in Chrome and Android settings, then try again.';
  if(e.name==='NetworkError')return 'Bluetooth lost contact. Move closer to the camera and reconnect.';
 }
 return err(e);
}
export class DjiConnection{
 private device:Device|null=null;private tx:Characteristic|null=null;private rx:Characteristic|null=null;
 private frames=new FrameReader();private seq=1;private serial:Promise<unknown>=Promise.resolve();private paired=false;
 private remoteId:number;private cameraId=0;private generation=0;private pairReject:((e:Error)=>void)|null=null;private pending=new Map<number,{set:number,cmd:number,resolve:(p:Uint8Array)=>void}>();
 status:DjiStatus|null=null;name='DJI Action 5 Pro';
 private onStatus:(s:DjiStatus|null)=>void;
 private onInfo:(s:string)=>void;
 private onDisconnect:()=>void;
 constructor(onStatus:(s:DjiStatus|null)=>void,onInfo:(s:string)=>void,onDisconnect:()=>void){
  this.onStatus=onStatus;this.onInfo=onInfo;this.onDisconnect=onDisconnect;
  let id:number=0;try{id=Number(localStorage.getItem('barn-dji-remote-id'))}catch{}
  if(!Number.isSafeInteger(id)||id<1||id>=0xffffffff){id=crypto.getRandomValues(new Uint32Array(1))[0]||1000;try{localStorage.setItem('barn-dji-remote-id',String(id))}catch{}}
  this.remoteId=id>>>0;
 }
 private next(){return this.seq++&0xffff}
 get connected(){return !!this.device?.gatt?.connected&&this.paired}
 private receive=(e:Event)=>{const value=(e.target as Characteristic).value;if(!value)return;for(const f of this.frames.push(new Uint8Array(value.buffer,value.byteOffset,value.byteLength)))void this.handle(f).catch(e=>this.onInfo(err(e)))};
 private lost=()=>{this.pairReject?.(Error('Bluetooth disconnected.'));this.disconnect();this.onDisconnect()};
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
   const gen=this.generation;
   const result=pairingResult(f.payload);if(!result)return;
   if(!result.allowed){this.pairReject?.(Error('Pairing was declined on the camera.'));this.disconnect();return}
   if(result.device!==DJI_ACTION5&&result.device!==0xff440000){this.pairReject?.(Error('Select the Osmo Action 5 Pro.'));this.disconnect();return}
   this.cameraId=result.device;
   await this.send(frame(0,0x19,pairingResponse(this.cameraId),f.seq,0x20));
   if(gen!==this.generation)return;
   this.paired=true;await this.send(frame(0x1d,5,subscribe(),this.next(),0));
   this.onInfo('Pairing accepted. Waiting for camera status…');return;
  }
  if(f.set===0x1d&&f.cmd===2&&this.paired){
   const s=decodeStatus(f.payload);if(s){this.status=s;this.onStatus(s)}
  }
 }
 async connect(code:number,verify=true,validate?:(id:string)=>void){
  const api=bluetoothApi();if(!api)throw Error('Use Chrome on the Android phone with Bluetooth enabled.');
  this.disconnect();
  const gen=this.generation;
  const check=()=>{if(gen!==this.generation)throw Error('Pairing cancelled.')};
  // requestDevice must be called directly from the user's Connect button.
  const device=await api.requestDevice({acceptAllDevices:true,optionalServices:[DJI_SERVICE]});
  check();
  // A second picker can return the existing Device object. Reject duplicates
  // before attaching listeners or disconnecting any transport.
  if(!device.id)throw Error('This browser did not provide a Bluetooth device ID.');
  validate?.(device.id);
  if(!device.gatt)throw Error('This device does not expose Bluetooth camera control.');
  this.device=device;this.name=device.name||'DJI Action 5 Pro';this.frames=new FrameReader();device.addEventListener('gattserverdisconnected',this.lost);
  try{
   const server=await device.gatt.connect();check();const service=await server.getPrimaryService(DJI_SERVICE);check();
   const rx=await service.getCharacteristic(DJI_NOTIFY);check();const tx=await service.getCharacteristic(DJI_WRITE);check();this.rx=rx;this.tx=tx;
   this.rx.addEventListener('characteristicvaluechanged',this.receive);await this.rx.startNotifications();check();
   this.onInfo(verify?'Confirm code '+String(code).padStart(4,'0')+' on the DJI camera.':'Waiting for DJI to reconnect; confirm on camera if prompted.');
   const ready=new Promise<void>((resolve,reject)=>{this.pairReject=reject;const until=Date.now()+35000;const poll=()=>{if(this.connected&&freshDji(this.status)){resolve();return}if(Date.now()>until){reject(Error('No camera status after pairing. Check camera power and wireless connection.'));return}if(this.device!==device){reject(Error('Pairing cancelled.'));return}setTimeout(poll,200)};poll()});
   // Attach rejection handler before sending in case camera rejects immediately.
   void ready.catch(()=>{});
   await this.send(frame(0,0x19,pairingRequest(this.remoteId,code,verify),this.next(),2));
   await ready;check();this.pairReject=null;
  }catch(e){if(gen===this.generation)this.disconnect();throw e}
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
