import {useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent} from 'react';
import {
  ArrowLeft, Bookmark, Camera, ChevronDown, Ellipsis, Scan, LoaderCircle, Maximize2, Minimize2,
  Pause, Play, Repeat1, RotateCcw, RotateCw, SkipBack, SkipForward,
  StepBack, StepForward, Tag, Volume2, VolumeX, ZoomIn, ZoomOut
} from 'lucide-react';
import type {Item, Point as Rally} from './visionArchive';
import './footagePlayer.css';

type Props = {
  items: Item[];
  initial: number;
  editing?: boolean;
  close: () => void;
  onFavorite: (item: Item) => void;
  onTag: (item: Item) => void;
};
type Angle = 'auto'|'base'|'side'|'split';
const angles: [Angle,string][] = [['auto','Auto'], ['base','Baseline'], ['side','Side'], ['split','Split']];
const fps = 30;
const clamp = (value:number,min:number,max:number) => Math.max(min, Math.min(max, value));
const title = (s:string) => s.replace(/^./, c=>c.toUpperCase());
const time = (n:number) => n<60?n.toFixed(2)+'s':Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');

// Only this published multi-angle edit can play off-site. Other recordings
// continue to use the scorebook's authenticated, same-origin media route.
const publishedReplay='https://barn-rally-replay.feynylon16.chatgpt.site/media/dual-20261231.mp4';
function segment(item:Item, duration=0) {
  const point = item.point;
  const src = item.event.id===22 && point?.publicReplay===true
    ? publishedReplay
    : '/api/games/vision/media/'+item.event.id+'/'+(point?'replay':encodeURIComponent(item.clip?.clip??''));
  const start = point?.start ?? item.at ?? 0;
  const length = duration || (item.clip?.duration_ms??0)/1000;
  const end = point?.end ?? (item.at==null ? length : Math.min(length||Infinity, start+12));
  return {src, start, end, point, frames:Math.max(1,Math.round((end-start)*fps))};
}
function camera(p:Rally|undefined, choice:Angle, offset:number) {
  if(!p)return 'raw';
  if(p.sideOnly)return 'side';
  if(choice!=='auto')return choice;
  return p.cuts?.find(([a,b])=>a<=offset && b>offset)?.[2] ?? 'base';
}

type PointXY={x:number,y:number};
type Magnification=PointXY & {scale:number};
const fit:Magnification={x:0,y:0,scale:1};
const maxZoom=4;
const limit=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));

// Coordinates are fractions of the untransformed player, relative to its
// center. Keeping those fractions across rotations avoids a jump in framing.
function reframe(initial:Magnification,zoom:number,start:PointXY,end:PointXY=start):Magnification{
 const scale=limit(zoom,1,maxZoom);
 if(scale===1)return fit;
 const ratio=scale/initial.scale,edge=(scale-1)/2;
 return {scale,
  x:limit(end.x-(start.x-initial.x)*ratio,-edge,edge),
  y:limit(end.y-(start.y-initial.y)*ratio,-edge,edge)};
}
type Snapshot={from:Magnification,center:PointXY,distance:number};
type ZoomProps={zoom:Magnification,change:(z:Magnification)=>void};
const center={x:0,y:0};
// The visible window and the centered video differ in Fill and Fit modes.
function anchorAt(el:HTMLElement,x:number,y:number){
 const r=el.getBoundingClientRect(),view=el.firstElementChild as HTMLElement|null;
 const width=view?.offsetWidth||r.width,height=view?.offsetHeight||r.height;
 return {x:(x-r.left-r.width/2)/width,y:(y-r.top-r.height/2)/height};
}
function Footage({zoom,change,toggle,children}:ZoomProps & {toggle:()=>void,children:ReactNode}){
 const layer=useRef<HTMLDivElement>(null);
 const zoomRef=useRef(zoom);
 zoomRef.current=zoom;
 const pointers=useRef(new Map<number,PointXY>());
 const base=useRef<Snapshot|null>(null);
 const dragged=useRef(false);
 const [panning,setPanning]=useState(false);
 function update(next:Magnification){zoomRef.current=next;change(next)}
 function sample(){
   const [a,b=a]=Array.from(pointers.current.values());
   return {
    center:anchorAt(layer.current!,(a.x+b.x)*.5,(a.y+b.y)*.5),
    distance:Math.hypot(a.x-b.x,a.y-b.y)
   };
 }
 function begin(e:ReactPointerEvent<HTMLDivElement>){
   if(e.button!==0||pointers.current.size>=2)return;
   if(!pointers.current.size)dragged.current=false;
   else dragged.current=true;
   pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
   e.currentTarget.setPointerCapture(e.pointerId);
   base.current={from:zoomRef.current,...sample()};
   setPanning(zoomRef.current.scale>1);
 }
 function track(e:ReactPointerEvent<HTMLDivElement>){
   const original=base.current;
   if(!original||!pointers.current.has(e.pointerId))return;
   pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
   const current=sample();
   const view=e.currentTarget.firstElementChild as HTMLElement;
   if(!dragged.current&&Math.hypot((current.center.x-original.center.x)*view.offsetWidth,(current.center.y-original.center.y)*view.offsetHeight)<4)return;
   dragged.current=true;
   const factor=original.distance>0?current.distance/original.distance:1;
   update(reframe(original.from,original.from.scale*factor,original.center,current.center));
 }
 function end(e:ReactPointerEvent<HTMLDivElement>){
   if(!pointers.current.delete(e.pointerId))return;
   if(e.type!=='pointerup')dragged.current=true;
   base.current=pointers.current.size?{from:zoomRef.current,...sample()}:null;
   if(!base.current)setPanning(false);
 }
 useEffect(()=>{
   const el=layer.current!;
   function wheel(e:WheelEvent){
     if(!e.deltaY||(!e.ctrlKey&&zoomRef.current.scale<=1&&!e.shiftKey))return;
     e.preventDefault();
     const r=el.getBoundingClientRect();
     const anchor=anchorAt(el,e.clientX,e.clientY);
     const old=zoomRef.current;
     const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?r.height:1);
     const next=reframe(old,old.scale*Math.exp(-delta*(e.ctrlKey ? .009 : .0022)),anchor);
     zoomRef.current=next;change(next);
   }
   // Block native pinch and wheel zoom only on the footage. The rest of
   // the page retains normal scrolling and accessibility zoom.
   const block=(e:Event)=>e.preventDefault();
   const gestures=['gesturestart','gesturechange','gestureend'];
   gestures.forEach(type=>el.addEventListener(type,block,{passive:false}));
   el.addEventListener('wheel',wheel,{passive:false});
   return()=>{el.removeEventListener('wheel',wheel);gestures.forEach(type=>el.removeEventListener(type,block))};
 },[change]);
 return <div className="fpWindow" ref={layer} data-zoomed={zoom.scale>1} data-panning={panning}
  title="Pinch or Ctrl-scroll to zoom. Drag to pan."
  onPointerDown={begin} onPointerMove={track} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
  onClick={()=>{if(!dragged.current&&!pointers.current.size)toggle()}}>
   <div className="fpLayer" style={{transform:zoom.scale===1?'none':'translate3d('+zoom.x*100+'%,'+zoom.y*100+'%,0) scale('+zoom.scale+')'}}>
    {children}
    <div className="fpMasks" aria-hidden="true"/>
   </div>
 </div>
}

/** The playlist index is independent of the encoded timeline. Tagged and
 * ranked queues can skip over games or run in reverse chronological order. */
export default function FootagePlayer({items,initial,close,onFavorite,onTag,editing}:Props){
  const root=useRef<HTMLElement>(null);
  const video=useRef<HTMLVideoElement>(null);
  const position=useRef(clamp(initial,0,items.length-1));
  const [index,setIndex]=useState(position.current);
  const item=items[index];
  const [duration,setDuration]=useState(0);
  const current=segment(item,duration);
  const {point,src,frames,start}=current;
  const [frame,show]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [muted,setMuted]=useState(false);
  const [needsTap,setNeedsTap]=useState(false);
  const [speed,setSpeed]=useState(1);
  const [busy,setBusy]=useState(true);
  const [error,fail]=useState(false);
  const [angle,setAngle]=useState<Angle>('auto');
  const [loop,setLoop]=useState(false);
  const [zoom,setZoom]=useState(fit);
  const [full,setFull]=useState(false);
  const [fitCourt,setFitCourt]=useState(false);
  const [panel,setPanel]=useState<'camera'|'more'|null>(null);
  const [idle,setIdle]=useState(false);
  const hideTimer=useRef<number|undefined>(undefined);
  const keyboardFocus=useRef(false);
  const [finished,setFinished]=useState(false);
  const drag=useRef<number|null>(null);
  const sought=useRef<number|null>(null);
  const pending=useRef<number|null>(null);
  const intent=useRef(true);
  const clock=useRef(0);
  const serial=useRef(0);
  const lastRetry=useRef<number|null>(null);
  const cameraMode=camera(point,angle,frame/fps);
  const shots=point?.hits?.filter(hit=>hit<=frame).length??0;
  const noun=point?'rally':item.at==null?'game':'clip';
  const range=()=>segment(items[position.current],duration);

  function display(f:number){clock.current=f;show(f)}
  function pause(){
    intent.current=false;
    video.current?.pause();
    setPlaying(false);
  }
  function play(){
    const el=video.current;
    if(!el)return;
    const key=serial.current;
    intent.current=true;
    el.play().catch(e=>{
      if(el!==video.current||key!==serial.current||e.name==='AbortError')return;
      pause();setBusy(false);
      // iPhone may deny autoplay after a route change or source switch.
      // Leave the requested rally queued for a direct user-initiated play.
      if(e.name==='NotAllowedError')setNeedsTap(true);
      else fail(true);
    });
  }

  // A seek is acknowledged by the decoder, never by a stale timeupdate.
  // New taps replace the pending index immediately, even before metadata.
  function seek(t:number){
    const el=video.current;
    pending.current=t;
    if(!el||el.readyState<1)return;
    try{el.currentTime=t}catch{fail(true);setBusy(false)}
  }
  function ready(){
    const el=video.current;
    if(!el||el.seeking||el.readyState<2)return;
    if(sought.current!==null){
      const t=sought.current;
      sought.current=null;
      if(Math.abs(t-el.currentTime)>.4/fps){seek(t);return}
    }
    const t=pending.current;
    if(t!==null && (el.currentTime<t-1/fps||el.currentTime>t+(el.paused?1/fps:.7))){
      // A decoder can complete an earlier seek after a fast burst of taps.
      // Reissue the current target once, without changing queue position.
      if(lastRetry.current!==t){lastRetry.current=t;seek(t)}
      else {pause();fail(true);setBusy(false)}
      return;
    }
    lastRetry.current=null;
    pending.current=null;setBusy(false);
  }
  function startVideo(reload=false){
    const el=video.current;
    if(!el)return;
    if(reload)el.load();
    if(intent.current)setNeedsTap(false);
    el.playbackRate=speed;
    el.muted=muted;
    seek(pending.current??(start+clock.current/fps));
    if(intent.current)play();
  }
  function jump(to:number,run=intent.current,f=0){
    if(!items[to])return;
    const same=segment(items[position.current]).src===segment(items[to]).src;
    const target=segment(items[to],same?duration:0);
    ++serial.current;lastRetry.current=null;
    position.current=to;setIndex(to);display(f);
    drag.current=null;sought.current=null;
    setFinished(false);fail(false);
    intent.current=run;
    // The half-frame bias avoids showing the last frame of the previous point.
    pending.current=target.start+(f+.5)/fps;
    if(!same){setDuration(0);setBusy(true);return}
    if(!run)pause();
    startVideo(!!video.current?.error);
  }
  function skip(dir:number){jump(position.current+dir)}
  function toggle(){
    if(error){intent.current=true;lastRetry.current=null;fail(false);setBusy(true);startVideo(true);return}
    if(intent.current){pause();return}
    if(finished){jump(0,true);return}
    if(video.current?.ended||clock.current===range().frames-1){jump(position.current,true);return}
    play();
  }
  function review(f:number){
    const r=range();
    const target=clamp(Math.round(f),0,r.frames-1);
    pause();setNeedsTap(false);setFinished(false);display(target);
    const t=r.start+(target+.5)/fps;
    // Keep only the newest preview while dragging to avoid starving the decoder.
    if(drag.current!==null&&video.current?.seeking){sought.current=t;return}
    sought.current=null;seek(t);
  }
  function endReview(){
    if(drag.current===null)return;
    drag.current=null;
    if(sought.current!==null){const t=sought.current;sought.current=null;seek(t)}
  }
  function step(dir:number){review(clock.current+dir)}
  function nudge(dir:number){
    const r=range();
    jump(position.current,intent.current,clamp(clock.current+dir*5*fps,0,r.frames-1));
  }
  function advance(ended=false){
    const el=video.current;
    if(!el||el.seeking||drag.current!==null||!intent.current)return;
    if(pending.current!==null){ready();if(pending.current!==null)return}
    const r=range(), t=el.currentTime;
    if(ended||r.end>0&&t>=r.end-.001){
      const next=position.current+1;
      if(loop){jump(position.current,true);return}
      if(!items[next]){
        review(r.frames-1);setFinished(true);return;
      }
      const target=segment(items[next]);
      // Consecutive points in the same game can play without pausing or seeking.
      if(!ended&&target.src===r.src&&Math.abs(target.start-r.end)<.001&&t<target.end){
        position.current=next;setIndex(next);display(Math.max(0,Math.floor((t-target.start)*fps+.001)));
      }else jump(next,true);
      return;
    }
    const f=clamp(Math.floor((t-r.start)*fps+.001),0,r.frames-1);
    if(f!==clock.current)display(f);
  }
  const tick=useRef(advance);tick.current=advance;

  useLayoutEffect(()=>{
    root.current?.focus({preventScroll:true});
    root.current?.scrollIntoView({block:'start'});
  },[]);
  useLayoutEffect(()=>{
    const el=video.current!;
    if(pending.current===null)pending.current=start+(start>0 ? .5/fps : 0);
    startVideo();
    let animation=0;
    function run(){
      if(!el.paused){tick.current();animation=requestAnimationFrame(run)}
    }
    function begin(){cancelAnimationFrame(animation);animation=requestAnimationFrame(run)}
    el.addEventListener('play',begin);
    if(!el.paused)begin();
    return ()=>{
      ++serial.current;el.removeEventListener('play',begin);cancelAnimationFrame(animation);
      const resume=intent.current;
      el.pause();intent.current=resume;
    };
  },[src]);
  useEffect(()=>{
    if(!busy)return;
    const timer=window.setTimeout(()=>{pause();setBusy(false);fail(true)},25000);
    return ()=>clearTimeout(timer);
  },[busy,index,src]);

  // Keep the same video, pointer gestures and queue mounted when entering
  // fullscreen. The two floating controls never reserve room below the court.
  const visible=!full||!playing||!!panel||error||!idle;
  function wake(){
    window.clearTimeout(hideTimer.current);
    setIdle(false);
    if(full&&playing&&!panel&&!error){
      hideTimer.current=window.setTimeout(()=>{
        if(!keyboardFocus.current)setIdle(true);
      },2700);
    }
  }
  useEffect(()=>{
    if(!full)setPanel(null);
    wake();
    return ()=>window.clearTimeout(hideTimer.current);
  },[full,playing,panel,error]);
  useLayoutEffect(()=>{
    if(!full)return;
    root.current?.focus({preventScroll:true});
    // Wide phone screens crop the baselines in Fill mode. Start each
    // orientation at 1× and respect manual framing until the next rotation.
    const landscape=window.matchMedia('(orientation: landscape)');
    function frameCourt(){
      setFitCourt(landscape.matches);
      setZoom(fit);
    }
    frameCourt();
    landscape.addEventListener('change',frameCourt);
    return ()=>landscape.removeEventListener('change',frameCourt);
  },[full]);
  function tapVideo(){
    if(!full){toggle();return}
    if(panel){setPanel(null);return}
    if(!playing){toggle();return}
    if(idle)wake();
    else {window.clearTimeout(hideTimer.current);setIdle(true)}
  }
  function fullscreen(){
    const node=root.current;
    if(!node)return;
    setPanel(null);
    setIdle(false);
    keyboardFocus.current=false;
    if(full){
      if(document.fullscreenElement===node)void document.exitFullscreen().catch(()=>setFull(false));
      setFull(false);
    }else{
      // iOS may only support native video fullscreen, which hides custom controls.
      setFull(true);
      if(document.fullscreenEnabled&&node.requestFullscreen)void node.requestFullscreen({navigationUI:'hide'}).catch(()=>{});
    }
  }
  useEffect(()=>{
    const change=()=>setFull(document.fullscreenElement===root.current);
    document.addEventListener('fullscreenchange',change);
    return ()=>document.removeEventListener('fullscreenchange',change);
  },[]);
  useEffect(()=>{if(editing)pause()},[editing]);
  function tag(){pause();if(full)fullscreen();onTag(item)}
  function back(){pause();if(full)fullscreen();close()}
  function switchView(choice:Angle){
    if(point&&(!point.sideOnly||choice==='auto'||choice==='side')){setAngle(choice);setZoom(fit)}
  }
  function magnify(dir:number){setZoom(z=>dir===0?fit:reframe(z,Math.round(z.scale*2+dir)/2,center))}
  function handleKey(e:KeyboardEvent){
    if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'))return;
    const target=e.target as HTMLElement;
    if(full&&e.key==='Escape'){
      if(panel)setPanel(null);else fullscreen();
      e.preventDefault();return;
    }
    if(full)wake();
    if(target.closest('input,select,textarea,[contenteditable=true]')||(!root.current?.contains(target)&&target!==document.body))return;
    if(e.key===' '&&target.closest('button'))return;
    switch(e.key.toLowerCase()){
      case ' ': case 'k':toggle();break;
      case 'arrowleft':skip(-1);break;
      case 'arrowright':skip(1);break;
      case ',':step(-1);break;
      case '.':step(1);break;
      case 'r':jump(position.current,true);break;
      case 'm':setMuted(m=>!m);break;
      case 'j':nudge(-1);break;
      case 'l':nudge(1);break;
      case 'f':fullscreen();break;
      case 'b':if(point)onFavorite(item);break;
      case 't':if(point)tag();break;
      case '+':case '=':magnify(1);break;
      case '-':magnify(-1);break;
      case '0':magnify(0);break;
      case '1':case '2':case '3':case '4':switchView(angles[+e.key-1][0]);break;
      case 'escape':if(full)fullscreen();else back();break;
      default:return;
    }
    e.preventDefault();
  }
  const keyboard=useRef(handleKey);keyboard.current=handleKey;
  useEffect(()=>{
    const listener=(e:KeyboardEvent)=>keyboard.current(e);
    window.addEventListener('keydown',listener);
    return ()=>window.removeEventListener('keydown',listener);
  },[]);

  const {game}=item;
  const name='Game '+game.number+(point?' · Rally '+point.rally:'');
  const teams=game.team1.map(title).join(' & ')+' vs '+game.team2.map(title).join(' & ');
  const date=new Date(item.event.day+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
  const percent=(f:number)=>100*clamp(f/Math.max(frames-1,1),0,1)+'%';
  const timeline=(
        <div className="fpTimeline">
          <div className="fpTrack" aria-hidden="true"><div style={{width:percent(frame)}}/>{point?.hits?.map((hit,i)=><i key={i} data-done={hit<=frame} style={{left:percent(hit)}}/>)}<b style={{left:percent(frame)}}/></div>
          <input type="range" aria-label={title(noun)+' timeline'} title="Drag to review. Ticks mark shots." min={0} max={frames-1} step={1} value={frame}
           aria-valuetext={time(frame/fps)+' of '+time(frames/fps)}
           onPointerDown={e=>{if(e.button===0){pause();drag.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId)}}}
           onPointerUp={endReview} onPointerCancel={endReview} onBlur={endReview} onLostPointerCapture={endReview}
           onChange={e=>review(+e.currentTarget.value)}/>
        </div>
  );
  const zoomControls=(
        <div className="fpZoom" role="group" aria-label="Footage zoom">
          <button type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={zoom.scale<=1} onClick={()=>magnify(-1)}><ZoomOut/></button>
          <button type="button" aria-label="Reset zoom" title="Reset zoom (0)" onClick={()=>magnify(0)}>{+zoom.scale.toFixed(1)}×</button>
          <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={zoom.scale>=maxZoom} onClick={()=>magnify(1)}><ZoomIn/></button>
        </div>
  );
  const playbackSpeed=(
          <label className="fpSpeed">{speed}×<ChevronDown/>
           <select aria-label="Playback speed" value={speed} onChange={e=>{setSpeed(+e.target.value);video.current!.playbackRate=+e.target.value}}>
            {[.25,.5,.75,1,1.25,1.5,2].map(s=><option value={s} key={s}>{s}×</option>)}
           </select>
          </label>
  );
  const viewChoices=(
    point?<div className="fpAngles" role="group" aria-label="Camera view">
         {angles.map(([a,label],i)=><button type="button" key={a} aria-pressed={angle===a}
          title={label+' ('+(i+1)+')'} aria-label={a==='side'?'Side view':a==='split'?'Split screen':label}
          disabled={point.sideOnly&&(a==='base'||a==='split')} onClick={()=>{switchView(a);setPanel(null)}}>{label}</button>)}
        </div>:<span>{item.clip?.camera_name||'Court recording'}</span>
  );
  const previous=<button type="button" aria-label={'Previous '+noun} title={'Previous '+noun+' (←)'} onClick={()=>skip(-1)} disabled={!index}><SkipBack fill="currentColor"/></button>;
  const next=<button type="button" aria-label={'Next '+noun} title={'Next '+noun+' (→)'} onClick={()=>skip(1)} disabled={index===items.length-1}><SkipForward fill="currentColor"/></button>;
  const playButton=<button type="button" className="fpPlay" aria-label={playing?'Pause':'Play'} onClick={toggle}>{playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</button>;
  const transport=(<>
    {previous}
    <button type="button" aria-label="Back 5 seconds" title="Back 5 seconds (J)" onClick={()=>nudge(-1)}><RotateCcw/><span>5</span></button>
    {playButton}
    <button type="button" aria-label="Forward 5 seconds" title="Forward 5 seconds (L)" onClick={()=>nudge(1)}><RotateCw/><span>5</span></button>
    {next}
  </>);
  const exitButton=<button type="button" aria-label={full?'Exit full screen':'Full screen'} title="Full screen (F)" onClick={fullscreen}>{full?<Minimize2/>:<Maximize2/>}</button>;
  const muteButton=<button type="button" aria-label={muted?'Unmute':'Mute'} title="Mute (M)" onClick={()=>setMuted(!muted)}>{muted?<VolumeX/>:<Volume2/>}</button>;
  const loopButton=<button type="button" aria-pressed={loop} aria-label={'Loop '+noun} title={'Loop '+noun} onClick={()=>setLoop(!loop)}><Repeat1/></button>;
  const backFrame=<button type="button" aria-label="Previous frame" title="Previous frame (,)" onClick={()=>step(-1)} disabled={frame<=0}><StepBack/></button>;
  const nextFrame=<button type="button" aria-label="Next frame" title="Next frame (.)" onClick={()=>step(1)} disabled={frame>=frames-1}><StepForward/></button>;
  return <section className="fp" aria-label="Replay player" ref={root} tabIndex={-1} data-full={full} data-fit={fitCourt} data-controls={visible}
    onPointerMove={e=>{if(full&&e.pointerType==='mouse'&&!e.buttons)wake()}}
    onPointerDownCapture={()=>{keyboardFocus.current=false}}
    onKeyDownCapture={e=>{if(full&&e.key==='Tab'){keyboardFocus.current=true;wake()}}}>
    <div className="fpHeader">
      <button type="button" onClick={back} aria-label="Back to results"><ArrowLeft/>Results</button>
      <div className="fpTitle" aria-live="polite"><b>{date} · {name}</b><span>{teams}</span></div>
      <span className="fpIndex">{index+1} / {items.length}</span>
    </div>
    <div className="fpStage">
      <div className="fpPicture" data-angle={cameraMode}>
        <Footage zoom={zoom} change={setZoom} toggle={tapVideo}>
          <video key={src} ref={video} playsInline disablePictureInPicture disableRemotePlayback preload="auto"
            muted={muted} src={src} aria-label={name+' · '+teams}
            onLoadedMetadata={e=>{
              const v=e.currentTarget;
              if(Number.isFinite(v.duration))setDuration(v.duration);
              v.playbackRate=speed;
              if(pending.current!==null)seek(pending.current);
            }}
            onLoadedData={ready} onSeeked={ready} onCanPlay={ready}
            onPlay={()=>{setPlaying(true);setNeedsTap(false)}} onPlaying={()=>{ready();setPlaying(true)}}
            onWaiting={()=>{if(!error&&drag.current===null)setBusy(true)}}
            onPause={e=>{
              if(e.currentTarget!==video.current||!e.currentTarget.paused)return;
              if(!e.currentTarget.ended&&!e.currentTarget.seeking)intent.current=false;
              setPlaying(false);
            }}
            onEnded={()=>advance(true)} onTimeUpdate={()=>advance()}
            onError={()=>{pause();setBusy(false);fail(true)}}/>
        </Footage>
        {point&&<>
         <div className="fpGame" aria-label={name+(point.total?' of '+point.total:'')}><b>G{game.number}</b><span>{point.rally}{point.total?' / '+point.total:''}</span></div>
         <div className="fpHits" aria-label={point.shots===null?'Partial rally':'Shot '+shots+' of '+point.shots}>
          {point.shots===null?'Partial':<><span>Shots</span>{shots}/{point.shots}</>}
         </div>
        </>}
        {cameraMode==='split'&&<div className="fpSplit" aria-hidden="true"><span>Side</span><span>Baseline</span></div>}
        {error?<div role="alert" className="fpError"><span>Video couldn’t load. Check your connection or sign in again.</span><button type="button" onClick={toggle}>Try again</button></div>
         :busy?<div className="fpSignal" role="status" aria-label="Loading video"><LoaderCircle/></div>
         :needsTap&&!playing?<button type="button" onClick={toggle} aria-label="Start video"
            style={{position:'absolute',inset:0,margin:'auto',height:48,width:'fit-content',paddingInline:16,background:'#111d21e8',color:'white'}}>
            <Play fill="currentColor"/>Tap to play
          </button>
         :!playing&&<span aria-hidden="true" className="fpPaused">{finished?'Play again':'Paused'}</span>}
      </div>
    </div>
    {full?<div className="fpOverlay" data-visible={visible}
      onPointerDown={()=>{keyboardFocus.current=false;wake()}}
      onFocus={e=>{keyboardFocus.current=e.target.matches(':focus-visible');wake()}}
      onBlur={()=>{keyboardFocus.current=false;wake()}}>
      <div className="fpScrub">{timeline}</div>
      <div className="fpCorner fpTransport" role="group" aria-label="Playback">
        {transport}
      </div>
      <div className="fpCorner fpOptions" role="group" aria-label="View controls">
        {point&&<button type="button" aria-label="Camera view" aria-expanded={panel==='camera'}
          title="Camera view" onClick={()=>setPanel(panel==='camera'?null:'camera')}>
          <Camera/><span>{point.sideOnly?'Side':angles.find(([a])=>a===angle)?.[1]}</span>
        </button>}
        <button type="button" aria-label="More controls" aria-expanded={panel==='more'}
          title="More controls" onClick={()=>setPanel(panel==='more'?null:'more')}><Ellipsis/></button>
        {exitButton}
      </div>
      {panel==='camera'&&point&&<div className="fpPopup fpViews">{viewChoices}</div>}
      {panel==='more'&&<div className="fpPopup fpMore" role="group" aria-label="Playback options">
        <div className="fpRow">{muteButton}{playbackSpeed}{loopButton}
          {point&&<button type="button" title="Favorite" aria-label="Favorite this rally" aria-pressed={point.saved}
            onClick={()=>onFavorite(item)}><Bookmark fill={point.saved?'currentColor':'none'}/></button>}
        </div>
        <div className="fpRow">{backFrame}<span className="fpTime">{time(frame/fps)} / {time(frames/fps)}</span>{nextFrame}</div>
        <div className="fpRow">{zoomControls}
          <button type="button" onClick={()=>{setFitCourt(!fitCourt);setZoom(fit);setPanel(null)}}>
            <Scan/>{fitCourt?'Fill screen':'Fit court'}
          </button>
        </div>
        {point&&<button type="button" className="fpTagAction" onClick={tag}><Tag/>{item.labels.length?'Edit tags':'Tag rally'}</button>}
      </div>}
    </div>:<>
    <div className="fpDesk">
      <div className="fpSeek">
        {backFrame}
        {timeline}
        {nextFrame}
        <div className="fpTime">{time(frame/fps)} <span>/ {time(frames/fps)}</span></div>
      </div>
      <div className="fpCenter">
        <div className="fpAux">
          {muteButton}
        {playbackSpeed}
        </div>
        <div className="fpTransport">
          {transport}
        </div>
        <div className="fpAux">
          {loopButton}
          {exitButton}
        </div>
      </div>
      <div className="fpModes">
        {viewChoices}
        {zoomControls}
      </div>
    </div>
    <div className="fpTools">
      <button type="button" aria-label={'Replay '+noun} title="Replay (R)" onClick={()=>jump(position.current,true)}><RotateCcw/>Replay</button>
      {point&&<>
       <button type="button" aria-label="Favorite this rally" title="Favorite (B)" aria-pressed={point.saved} onClick={()=>onFavorite(item)}><Bookmark fill={point.saved?'currentColor':'none'}/>{point.saved?'Saved':'Save'}</button>
       <button type="button" aria-label={item.labels.length?'Edit tags':'Tag rally'} title="Tag (T)" onClick={tag}><Tag/>{item.labels.length?'Edit tags':'Tag rally'}</button>
      </>}
      {point?.sideOnly&&<span role="status">Side view only for this rally</span>}
      {item.labels.map((l,i)=><span className="fpLabel" key={i}>{l.kind}{l.player?' · '+title(l.player):''}</span>)}
    </div>
    </>}
  </section>;
}
