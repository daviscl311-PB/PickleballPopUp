// Video time is scoped to a single game and uses server timestamps so all
// devices agree on the endpoint. Never reuse yesterday's or the last game's sync.
export type VideoGame = {sgid:number|string,status?:string,startedat?:string|null,endedat?:string|null,opening?:{confirmedAt?:string}|null}
export type VideoSync = {sgid:string,startAt:number}
export type CameraStatus = {online:boolean,state:string,sgid:number|null,videoStart:number|null,clips?:{sgid:number,video_start:number,status:string}[]}
type Clock = {state:'idle'|'waiting'|'running'|'ended',source:'auto'|'manual'|null,startAt:number|null,elapsed:number|null}
const validTime=(t:unknown):t is number=>typeof t==='number'&&Number.isFinite(t)&&t>0
export function videoClock(games:VideoGame[],manual:VideoSync|null,vision:CameraStatus|null,now:number):Clock {
  const active=games.find(g=>g.status==='in_progress')
  const ended=games.filter(g=>['completed','uncounted'].includes(g.status??'')&&Number.isFinite(Date.parse(g.endedat??'')))
    .sort((a,b)=>Date.parse(b.endedat!)-Date.parse(a.endedat!))[0]
  const g=active??ended
  if(!g)return {state:'idle',source:null,startAt:null,elapsed:null}
  if(active&&(!g.opening?.confirmedAt||!g.startedat))return {state:'waiting',source:null,startAt:null,elapsed:null}
  const sgid=String(g.sgid)
  const direct=String(vision?.sgid)===sgid&&validTime(vision?.videoStart)?vision.videoStart:null
  const fromClip=vision?.clips?.find(c=>String(c.sgid)===sgid&&validTime(c.video_start))?.video_start??null
  const auto=direct??fromClip
  const manualStart=manual?.sgid===sgid&&validTime(manual.startAt)?manual.startAt:null
  const startAt=auto??manualStart
  const source=auto!==null?'auto':manualStart!==null?'manual':null
  // Hold at the authoritative end time (including uncounted games), not when
  // the remote happened to receive its polling response.
  const endpoint=active?now:Date.parse(g.endedat!)
  return {state:active?'running':'ended',source,startAt,elapsed:startAt===null?null:Math.max(0,endpoint-startAt)}
}
