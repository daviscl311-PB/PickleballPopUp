import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CalendarDays,Play,Clapperboard,ChevronDown,ChartNoAxesCombined,Users,Bookmark,StretchHorizontal,Tag,Flame,Radio,Timer,Film,RefreshCw,X,Trophy,Maximize2,SkipForward,SkipBack} from 'lucide-react';
import {assemble,selectItems,type ArchiveEvent,type Catalog,type Item,type Filter} from './visionArchive';

export const replayOrigin='https://barn-rally-replay.feynylon16.chatgpt.site';
export const cameraOrigin='https://barn-court-cam.feynylon16.chatgpt.site';
const book='https://pickleball-gqua.onrender.com';
export const tagOptions=[['Body Bag','Body Bags'],['Great Rally','Great Rallies'],['Net Cord','Net Cords'],['Winner','Winners'],['Outburst','Outbursts'],['Replay','Replays'],['ATP','ATPs'],['Great Get','Great Gets'],['Saved','Favorites']];
const plural=(v:string)=>tagOptions.find(a=>a[0]===v)?.[1]??v;
const fmt=(stamp:string,month=false)=>new Date(stamp+(month?'-01':'')+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',...(!month?{day:'numeric'}:{}),year:'numeric'});
const size=(n:number,t:string)=>n+' '+t+(n===1?'':'s');
const title=(s:string)=>s.replace(/^\w/,c=>c.toUpperCase());
const team=(g:Item['game'])=>g.team1.map(title).join(' & ')+' vs '+g.team2.map(title).join(' & ');
const pointName=(it:Item)=>'G'+it.game.number+(it.point?' · Rally '+it.point.rally:it.at!==undefined?' · '+time(it.at):'');
function time(sec:number){return Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0')}
const groupBy=<T,>(a:T[],key:(r:T)=>string)=>{const map=new Map<string,T[]>();for(const r of a){const k=key(r);if(!map.has(k))map.set(k,[]);map.get(k)!.push(r)}return [...map.values()]};
type Page='replays'|'highlights'|'analytics';
type Props={direct?:boolean,tools?:React.ReactNode,events:ArchiveEvent[],catalogs:Catalog[],initial?:URLSearchParams,here?:boolean,liveId?:number,onManage?:string,onUpdate?:()=>void,notice?:string,loading?:boolean};
export function startLink(group:Item[],item:Item,here=false,embed=false){
 const root=here?location.origin:replayOrigin;
 if(item.point){
   const p=new URLSearchParams({event:String(item.event.id),play:'1'});
   if(embed)p.set('embed','1');
   const seq=group.filter(x=>x.event.id===item.event.id&&x.point).map(x=>x.point!.index);
   const q=new URLSearchParams({q:seq.join(','),start:String(item.point.index)});
   return root+'/?'+p+'#queue?'+q;
 }
 const p=new URLSearchParams({role:'vision',tab:embed?'player':'footage',event:String(item.event.id),clip:item.clip!.clip,autoplay:'1'});
 if(item.at!=null){p.set('at',String(item.at));p.set('moment','1')}
 return cameraOrigin+'/?'+p;
}
function Watch({items,focus,here,close}:{items:Item[],focus:Item,here:boolean,close:()=>void}){
 const [pos,setPos]=useState(Math.max(0,items.indexOf(focus)));
 const frame=useRef<HTMLIFrameElement>(null);
 const [ok,setReady]=useState(false);
 const [wait,setWait]=useState(false);
 const [height,setHeight]=useState(650);
 const item=items[pos]??focus;
 // Keep a single decoder alive for neighboring points. Only replace the
 // document when moving to a different recording.
 const block=useMemo(()=>{
  const same=(o:Item)=>o?.point&&item.point&&o.event.id===item.event.id;
  let lo=pos,hi=pos;
  while(lo>0&&same(items[lo-1]))lo--;
  while(hi+1<items.length&&same(items[hi+1]))hi++;
  return {lo,hi,list:items.slice(lo,hi+1)};
 },[items,pos,item]);
 const [entry,setEntry]=useState(focus);
 const playerSrc=startLink(block.list,entry,here,true);
 const origin=new URL(playerSrc).origin;
 const goto=useCallback((i:number)=>{
  if(!items[i])return;
  if(items[i].point&&i>=block.lo&&i<=block.hi&&ok){
   frame.current?.contentWindow?.postMessage({type:'barn:seek',index:items[i].point!.index},origin);
  }else{setEntry(items[i]);setReady(false);setWait(false)}
  setPos(i);
 },[items,block.lo,block.hi,ok,origin]);
 useEffect(()=>{
  if(ok)return;
  const t=setTimeout(()=>setWait(true),5500);return()=>clearTimeout(t);
 },[ok,playerSrc]);
 useEffect(()=>{
  function receive(ev:MessageEvent){
   if(ev.source!==frame.current?.contentWindow||ev.origin!==origin)return;
   const m=ev.data;
   if(m?.type==='barn:raw-ready'||m?.type==='barn:ready'){setReady(true);setWait(false)}
   if(m?.type==='barn:resize'&&Number.isFinite(m.height))setHeight(Math.max(360,Math.min(m.height,1600)));
   if(m?.type==='barn:playing'){
    const idx=items.findIndex((r,i)=>i>=block.lo&&i<=block.hi&&r.point?.index===m.index);
    if(idx>=0)setPos(idx);
   }
   if(m?.type==='barn:ended'||m?.type==='barn:raw-ended')goto(block.hi+1);
  }
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[items,block.lo,block.hi,goto,origin]);
 const box=useRef<HTMLDivElement>(null);
 useEffect(()=>{box.current?.scrollIntoView({block:'start'});box.current?.focus({preventScroll:true})},[]);
 const link=startLink(block.list,item,here);
 return <div className="bvWatch" ref={box} tabIndex={-1}>
  <div className="bvTools">
   <button onClick={close}><X/>Close player</button>
   <span>{pos+1} / {items.length}</span>
   <a href={link} target="_blank" rel="noreferrer"><Maximize2/>Open player</a>
  </div>
  {wait&&!ok&&<p className="bvCall" role="status">If the private video didn’t load, <a href={link} target="_blank" rel="noreferrer">open the player directly</a> to sign in.</p>}
  <iframe ref={frame} className={item.point?'bvFrame':'bvFrame bvRaw'} title="BARn Vision replay player" src={playerSrc} allow="fullscreen; autoplay" allowFullScreen style={item.point?{height}:undefined}/>
  <div className="bvFoot"><button className="bvSmall" aria-label="Previous result" disabled={!pos} onClick={()=>goto(pos-1)}><SkipBack/></button>
    <div><strong>{pointName(item)} · {fmt(item.event.day)}</strong><small>{team(item.game)}</small></div>
    <button className="bvSmall" aria-label="Next result" disabled={pos+1>=items.length} onClick={()=>goto(pos+1)}><SkipForward/></button></div>
 </div>
}
const playersOf=(row:Item)=>[...row.game.team1,...row.game.team2];
function Picker({label,value,items,onChange,icon}:{label:string,value:string,items:[string,string][],onChange:(s:string)=>void,icon:React.ReactNode}){
 return <label className="bvSelect" data-active={!!value}>{icon}<span>{items.find(([k])=>k===value)?.[1]||value||label}</span><ChevronDown/>
 <select aria-label={label} value={value} onChange={e=>onChange(e.currentTarget.value)}>{!items.some(([k])=>k===value)&&value&&<option value={value}>{value}</option>}{items.map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label>
}
export default function Library({direct:external=false,tools,events,catalogs,initial,here=false,liveId,onManage,onUpdate,notice,loading}:Props){
 const startTab=initial?.get('tab');
 const [tab,setTab]=useState<Page>(startTab==='analytics'?'analytics':startTab==='highlights'||initial?.get('tag')?'highlights':'replays');
 const [choice,setChoice]=useState<Filter>(()=>({event:Number(initial?.get('event'))||undefined,month:initial?.get('month')||'',day:initial?.get('day')||'',player:initial?.get('player')?.toLowerCase()||'',tag:initial?.get('tag')||'',longest:initial?.get('sort')==='longest'}));
 const [limit,setLimit]=useState(30);
 const [watch,play]=useState<{items:Item[],focus:Item,sequence:number}|null>(null);
 const opener=useRef<HTMLElement|null>(null);
 const [expanded,expand]=useState('');
 const all=useMemo(()=>assemble(events,catalogs),[events,catalogs]);
 const data=useMemo(()=>selectItems(all,{...choice,highlights:tab==='highlights'}),[all,choice,tab]);
 const days=[...new Set(all.map(r=>r.event.day))].sort().reverse();
 const months=[...new Set(days.map(d=>d.slice(0,7)))];
 const uniquePlayers=[...new Set(all.flatMap(playersOf).map(s=>s.trim().toLowerCase()).filter(Boolean))].sort();
 const parts=groupBy(data,r=>String(r.event.id));
 const matches=groupBy(data,r=>r.event.id+'-'+r.game.sgid);
 const filtered=!!(choice.player||choice.tag||choice.day||choice.month||choice.longest||choice.event);
 const individual=tab==='highlights'||!!choice.tag||!!choice.longest;
 const editing=!!watch;
 const start=(list:Item[],focus=list[0])=>{
  if(!focus)return;
  if(external){
   const target=new URL(replayOrigin);
   target.searchParams.set('library','1');target.searchParams.set('from','scorebook');
   const params=new URLSearchParams(location.search);
   for(const key of ['month','day','tag','event','player','sort','tab']){const value=params.get(key);if(value)target.searchParams.set(key,value)}
   target.hash='watch?first='+focus.id+'&items='+list.map(r=>r.id).join(',');
   location.assign(target.href);return;
  }
  opener.current=document.activeElement as HTMLElement;play(w=>({items:list,focus,sequence:(w?.sequence??0)+1}))};
 const stop=()=>{play(null);setTimeout(()=>opener.current?.focus(),0);onUpdate?.()};
 function change(next:Filter={},target:Page=tab,clear=false){
  const n=clear?next:{...choice,...next};
  setChoice(n);setTab(target);setLimit(30);expand('');play(null);
  const q=new URLSearchParams(location.search);
  for(const key of ['event','month','day','tag','player','sort','tab'])q.delete(key);
  if(here)q.set('library','1');
  if(target!=='replays')q.set('tab',target);
  for(const k of ['event','month','day','player','tag'] as const)if(n[k])q.set(k,String(n[k]));
  if(n.longest)q.set('sort','longest');
  history.replaceState(history.state,'',location.pathname+'?'+q);
 }
 const direct=new URLSearchParams({library:'1'});
 for(const k of ['event','month','day','player','tag'] as const)if(choice[k])direct.set(k,String(choice[k]));
 if(choice.longest)direct.set('sort','longest');
 if(tab!=='replays')direct.set('tab',tab);
 const pointCount=data.filter(i=>i.point).length;
 const marked=selectItems(all,{...choice,tag:'',longest:false,highlights:true});
 const tagCounts=(k:string)=>marked.filter(r=>k==='Saved'?r.point?.saved:r.labels.some(l=>l.kind===k)).length;
 const eachTag=[...tagOptions,...[...new Set(all.flatMap(r=>r.labels.map(l=>l.kind)))].filter(t=>!tagOptions.some(([k])=>k===t)).map(t=>[t,t])];
 const summary=pointCount===data.length?data.length+(data.length===1?' rally':' rallies'):individual?size(data.length,'moment'):size(matches.length,'game');
 const month=choice.month||'';
 const selectedEvent=all.find(x=>x.event.id===choice.event)?.event??events.find(e=>e.id===choice.event);
 const moment=(r:Item,list:Item[],rank?:number)=><button key={r.id} className="bvMoment" onClick={()=>start(list,r)}>
  <span className="bvOrdinal">{rank?'#'+rank:<Play size={16} fill="currentColor"/>}</span>
  <span className="bvMomentText"><strong>{pointName(r)} · {r.labels.length?r.labels.map(l=>l.kind+(l.player?' · '+title(l.player):'')).join(' / '):r.point?.note||team(r.game)}</strong>
  <small>{fmt(r.event.day)} · {team(r.game)}</small></span>
  <span className="bvLength">{r.point?(r.point.shots!=null?size(r.point.shots,'shot'):'Partial'):'Clip'}<small>{r.point?r.point.seconds.toFixed(1)+'s':'Tagged'}</small></span>
 </button>;
 const needsIndex=selectItems(all,{...choice,longest:false,tag:undefined}).some(x=>!x.point);
 const stats=data.filter(r=>r.point&&r.point.shots!=null);
 const peak=selectItems(all,{...choice,longest:true})[0];
 const reviewId=choice.event??parts[0]?.[0].event.id;
 return <div className="bv">
  <div className="bvMast">
   <h1>BAR<span>n</span> Vision</h1>
   {liveId&&<a className="bvLive" href={cameraOrigin+'/?role=vision&tab=live&event='+liveId}><Radio/>Watch live</a>}
   {onManage&&<a href={onManage} className="bvMinor">Manage recordings</a>}
  </div>
  <nav className="bvNav" aria-label="BARn Vision">{([['replays','Replays',Clapperboard],['highlights','Highlights',Flame],['analytics','Analytics',ChartNoAxesCombined]] as const).map(([key,name,Icon])=><button key={key} aria-pressed={key===tab} onClick={()=>change({tag:'',longest:false},key)}><Icon/>{name}</button>)}</nav>
  {tools}
  {editing&&watch&&<Watch key={watch.sequence} {...watch} here={here} close={stop}/>}
  <section className="bvFilters" aria-label="Find footage">
   <Picker label="Month" icon={<CalendarDays/>} value={month} items={[['','All months'],...months.map(m=>[m,fmt(m,true)] as [string,string])]} onChange={m=>change({month:m,day:'',event:undefined})}/>
   <Picker label="Day" icon={<Timer/>} value={choice.day||selectedEvent?.day||''} items={[['','All days'],...days.filter(d=>d.startsWith(month)).map(d=>[d,fmt(d)] as [string,string])]} onChange={d=>change({day:d,event:undefined})}/>
   <Picker label="Player on court" icon={<Users/>} value={choice.player||''} items={[['','All players'],...uniquePlayers.map(n=>[n,title(n)] as [string,string])]} onChange={p=>change({player:p})}/>
   <Picker label="Tag" icon={<Tag/>} value={choice.tag||''} items={[['','All tags'],...eachTag.map(([k,v])=>[k,v] as [string,string])]} onChange={t=>change({tag:t},t?'highlights':tab)}/>
   {filtered&&<button className="bvClear" onClick={()=>change({},'replays',true)}>Clear filters</button>}
  </section>
  {choice.event&&<button className="bvLimit" onClick={()=>change({event:undefined})}>Session {choice.event} only <X/> Browse all sessions</button>}
  {tab!=='analytics'&&<div className="bvChips">
   <button aria-pressed={!!choice.longest} onClick={()=>change({longest:!choice.longest})}><StretchHorizontal/>Longest rallies</button>
   {eachTag.map(([k,v])=><button key={k} aria-pressed={choice.tag===k} onClick={()=>change({tag:choice.tag===k?'':k},choice.tag===k?'replays':'highlights')}>
     {k==='Saved'?<Bookmark/>:k==='Body Bag'?<Flame/>:null}{v} <span>{tagCounts(k)}</span></button>)}
  </div>}
  {notice&&<div className="bvCall" role="status">{notice} {!here&&<a href={replayOrigin+'/?'+direct} target="_blank" rel="noreferrer">Open private player</a>} {onUpdate&&<button onClick={onUpdate}><RefreshCw/>Retry</button>}</div>}
  {loading&&!data.length?<p className="bvCall" role="status">Loading private recordings…</p>:!data.length?<div className="bvZero"><Film/><h2>{choice.tag?'No '+plural(choice.tag).toLowerCase()+' found':'No matching footage'}</h2>
    <p>{choice.longest?'This selection has no rallies with shot counts.':filtered?'Try another month, player or tag.':'No verified videos for this selection yet.'}</p>
    {filtered&&<button className="bvPrimary" onClick={()=>change({},'replays',true)}>Show all footage</button>}
    {!here&&!catalogs.length&&!notice&&<a href={replayOrigin+'/?'+direct} target="_blank" rel="noreferrer">Open private replay library</a>}</div>
  :tab==='analytics'?<div className="bvStats"><h2>Video analytics</h2>
   <div className="bvFigures">{[[matches.length,'Games'],[stats.length,'Counted rallies'],[stats.reduce((a,r)=>a+(r.point?.shots||0),0).toLocaleString('en-US'),'Shots'],[peak?.point?.shots??'—','Longest by shots']].map(([n,l])=><div key={l}><b>{n}</b><span>{l}</span></div>)}</div>
   <p>Shot totals include all four players in the selected rallies. Partial rallies and unindexed footage are excluded from shot counts.</p>
   {peak&&<button className="bvPrimary" onClick={()=>start([peak])}><Trophy/>Watch longest rally</button>}
   <a className="bvMinor" href={cameraOrigin+'/?role=vision&tab=analytics'+(reviewId?'&event='+reviewId:'')}>Game review</a>
   <a className="bvMinor" href={book+'/player-analytics'}>BARnalytics</a>
   <h2>Tagged moments</h2><div className="bvChips">{eachTag.filter(([k])=>tagCounts(k)>0).map(([k,v])=><button key={k} onClick={()=>change({tag:k},'highlights')}>{v} · {tagCounts(k)}</button>)}</div></div>
  :<>
   <div className="bvHeading"><div><h2>{choice.longest?'Longest rallies':choice.tag?plural(choice.tag):tab==='highlights'?'Highlights':choice.player?title(choice.player)+' on court':'Game days'}</h2>
    <p>{choice.longest?'Most shots first · Duration breaks ties':summary+' · '+size(parts.length,'session')}{choice.player&&individual&&' · '+title(choice.player)+' on court'}</p></div>
    <button className="bvPrimary" onClick={()=>start(data)}><Play fill="currentColor"/>Play all</button></div>
   {needsIndex&&<p className="bvHint">Full recordings without a rally index can be watched by game. Only counted rallies appear in the rankings.</p>}
   {individual?<div className="bvList">{data.slice(0,limit).map((r,i)=>moment(r,data,choice.longest?i+1:undefined))}
      {data.length>limit&&<button className="bvMore" onClick={()=>setLimit(limit+30)}>Show more · {data.length-limit} remaining</button>}</div>:
     parts.map((list,i)=>{
       const e=list[0].event;
       const games=groupBy(list,r=>String(r.game.sgid));
       const indexed=list.filter(r=>r.point);
       const hits=indexed.reduce((n,r)=>n+(r.point?.shots??0),0);
       const partial=games.length-new Set(indexed.map(r=>r.game.sgid)).size;
       const hero=here&&e.id===22;
       return <section className="bvDay" key={e.id}>
         <div className={'bvBanner'+(hero?' bvPhoto':'')} style={hero?{backgroundImage:"linear-gradient(90deg,#0e1a1ff5,#0e1a1fbf 42%,#0e1a1f1a 100%),url(/poster.jpg)"}:undefined}>
          <div><div className="bvOver">{e.place||'BARn Boys'} · {size(games.length,'game')}</div>
          <h3>{fmt(e.day)}</h3>
          <p>{indexed.length?indexed.length+' rallies · '+hits.toLocaleString('en-US')+' shots'+(partial?' · '+partial+' full games':''):'Full recordings'}</p></div>
          <button className="bvWatchDay" onClick={()=>start(list)}><Play fill="currentColor"/>{choice.player?'Play matches':'Play session'}</button>
         </div>
         {games.map(set=>{
           const row=set[0],g=row.game;
           const open=expanded===row.id;
           return <div className="bvGame" key={row.id}>
            <div className="bvGameRow">
             <button className="bvGameMain" onClick={()=>start(set)} aria-label={'Play Game '+g.number+' · '+team(g)}>
              <span className="bvG">G{g.number}</span><span className="bvTeams"><strong>{team(g)}</strong>
              <small>{row.point?set.length+' rallies · '+time(set.reduce((sum,r)=>sum+(r.point?.seconds||0),0)):'Full recording'+(row.clip?.duration_ms?' · '+time(row.clip.duration_ms/1000):'')}{row.clip?.interrupted?' · Partial':''}</small></span>
              {g.team1score!=null&&g.team2score!=null&&<span className="bvScore">{g.team1score}–{g.team2score}</span>}<span className="bvPlay"><Play fill="currentColor"/></span>
             </button>
             {row.point&&<button className="bvExpand" aria-label={(open?'Hide':'Show')+' Game '+g.number+' rallies'} aria-expanded={open} onClick={()=>expand(open?'':row.id)}><ChevronDown/></button>}
            </div>
            {open&&<div className="bvSub">{set.map(r=>moment(r,set))}</div>}
           </div>
         })}
       </section>
     })}
  </>}
  {!here&&!catalogs.length&&!loading&&data.length>0&&!tools&&<a className="bvAccess" target="_blank" rel="noreferrer" href={replayOrigin+'/?library=1'}>Open private rally player</a>}
 </div>
}
