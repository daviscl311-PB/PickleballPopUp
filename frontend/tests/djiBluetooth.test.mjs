import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DjiConnection, BluetoothSlots, DJI_ACTION5, DJI_NOTIFY, FrameReader, frame, canStart, canTag, bluetoothProblem} from '../src/djiBluetooth.ts';

// Fake the Web Bluetooth boundary, keeping the actual DJI notify stream,
// framing, command serialization, duplicate checks and state parsing in use.
function camera(id,{decline=false}={}){
  const reader=new FrameReader();
  const commands=[];
  const rx=Object.assign(new EventTarget(),{startNotifications:async()=>{}});
  const device=Object.assign(new EventTarget(),{id,commands});
  function notify(set,cmd,payload,seq=0){
    const packet=frame(set,cmd,payload,seq,0);
    for(const chunk of [packet.slice(0,8),packet.slice(8)]){
      rx.value=new DataView(chunk.buffer);
      rx.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  const status=recording=>notify(0x1d,2,Uint8Array.of(1,recording?3:1,10,6,0,0,0));
  const tx={async writeValueWithoutResponse(bytes){
    for(const msg of reader.push(bytes)){
      if(msg.response)continue;
      if(msg.set===0&&msg.cmd===0x19){
        const answer=new Uint8Array(29);
        new DataView(answer.buffer).setUint32(0,DJI_ACTION5,true);
        answer[26]=2;
        answer[27]=decline?1:0;
        notify(0,0x19,answer,msg.seq);
      }else if(msg.set===0x1d&&msg.cmd===5)status(false);
      else if(msg.set===0x1d&&msg.cmd===3){
        const start=msg.payload[4]===0;
        commands.push(start?'start':'stop');
        status(start);
      }else if(msg.set===0&&msg.cmd===0x11)commands.push('mark');
    }
  }};
  device.gatt={
    connected:false,
    async connect(){this.connected=true;return this},
    async getPrimaryService(){return {async getCharacteristic(uuid){return uuid===DJI_NOTIFY?rx:tx}}},
    disconnect(){this.connected=false;device.dispatchEvent(new Event('gattserverdisconnected'))}
  };
  return device;
}
function setup(t,choices){
  const slots=new BluetoothSlots();
  const create=()=>new DjiConnection(()=>{},()=>{},()=>{});
  const a=create(),b=create();
  const old=Object.getOwnPropertyDescriptor(navigator,'bluetooth');
  Object.defineProperty(navigator,'bluetooth',{configurable:true,value:{async requestDevice(){
    const device=choices.shift();
    if(!device)throw new DOMException('Cancelled','NotFoundError');
    return device;
  }}});
  t.after(()=>{
    a.disconnect();b.disconnect();
    if(old)Object.defineProperty(navigator,'bluetooth',old);
    else delete navigator.bluetooth;
  });
  const connect=(conn,slot)=>conn.connect(1234,true,id=>slots.validate(slot,id));
  return {a,b,connect,slots};
}
test('two Action 5 Pro devices start, mark and stop independently',async t=>{
  const first=camera('one'),second=camera('two');
  const {a,b,connect}=setup(t,[first,second]);
  await Promise.all([connect(a,1),connect(b,2)]);
  assert.ok(canStart(a.status)&&canStart(b.status));
  await Promise.all([a.setRecording(true),b.setRecording(true)]);
  assert.ok(canTag(a.status)&&canTag(b.status));
  await a.highlight();
  await a.setRecording(false);
  assert.equal(a.status.recording,false);
  assert.equal(b.status.recording,true);
  await b.setRecording(false);
  assert.deepEqual(first.commands,['start','mark','stop']);
  assert.deepEqual(second.commands,['start','stop']);
});
test('a duplicate pick or cancelled picker never touches the recording DJI',async t=>{
  const first=camera('one');
  const {a,b,connect}=setup(t,[first,first,null]);
  await connect(a,1);
  await a.setRecording(true);
  await assert.rejects(connect(b,2),/already paired/);
  await assert.rejects(connect(b,2),e=>bluetoothProblem(e).includes('No camera selected'));
  assert.equal(b.connected,false);
  assert.equal(a.connected,true);
  assert.ok(canTag(a.status));
  assert.deepEqual(first.commands,['start']);
});
test('a dropped slot must reconnect to its own device; stale telemetry cannot arm',async t=>{
  const first=camera('one'),second=camera('two');
  const {a,b,connect}=setup(t,[first,second,camera('other'),second]);
  await Promise.all([connect(a,1),connect(b,2)]);
  second.gatt.disconnect();
  assert.equal(b.connected,false);
  assert.equal(b.status,null);
  assert.equal(canStart(b.status),false);
  assert.equal(canStart(a.status,a.status.at+3500),false);
  await assert.rejects(connect(b,2),/original camera/);
  await connect(b,2);
  assert.ok(a.connected&&b.connected);
});
test('declining the camera code does not report ready',async t=>{
  const {a,connect}=setup(t,[camera('one',{decline:true})]);
  await assert.rejects(connect(a,1),/declined/);
  assert.equal(a.connected,false);
  assert.equal(canStart(a.status),false);
});
