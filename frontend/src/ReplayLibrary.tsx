import {useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {ArrowDownWideNarrow,CalendarDays,ChartNoAxesCombined,ChevronDown,Clapperboard,Film,Flame,Play,Radio,Tag,Trophy,Users,X} from 'lucide-react';
import {assemble,selectItems,type ArchiveEvent,type Catalog,type Item,type Filter} from './visionArchive';
import FootagePlayer from './FootagePlayer';

export const tagOptions=[
  ['Body Bag','Body Bags'],['Great Rally','Great Rallies'],['Great Get','Great Gets'],['ATP','ATPs'],
  ['Winner','Winners'],['Net Cord','Net Cords'],['Outburst','Outbursts'],['Replay','Replays'],['Saved','Favorites']
];
const tabs=[['replays','Games',Clapperboard],['highlights','Highlights',Flame],['analytics','Analytics',ChartNoAxesCombined]] as const;
type Tab=typeof tabs[number][0];
type Props={
  events:ArchiveEvent[]; catalogs:Catalog[]; initial?:URLSearchParams; liveId?:number;
  editing?:boolean; onManage?:string; onUpdate?:()=>void; notice?:string; loading?:boolean; tools?:ReactNode;
  onTag:(item:Item)=>void; onFavorite:(item:Item)=>void;
};
type Queue={ids:string[]; first:string};
const name=(s:string)=>s.trim().replace(/^./,x=>x.toUpperCase());
const matchup=(g:Item['game'])=>[g.team1,g.team2].map(t=>t.map(name).join(' & ')).join(' vs ');
const quantity=(n:number,noun:string)=>n.toLocaleString('en-US')+' '+(n===1?noun:noun==='rally'?'rallies':noun+'s');
const time=(seconds:number)=>{const s=Math.round(seconds);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const date=(d:string,short=false)=>{
  const value=new Date(d+(d.length===7?'-01':'')+'T12:00:00Z');
  return Number.isFinite(+value)?value.toLocaleDateString('en-US',{month:short?'short':'long',year:'numeric',day:d.length>7?'numeric':undefined,timeZone:'UTC'}):d;
};
const unique=(values:string[])=>[...new Set(values.filter(Boolean))];
function group(rows:Item[],by:(item:Item)=>number|string){
  const groups=new Map<string|number,Item[]>();
  for(const row of rows){
    const key=by(row);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(row);
  }
  return [...groups.values()];
}
const gamesOf=(rows:Item[])=>group(rows,r=>r.event.id+'-'+r.game.sgid);
const playable=(r:Item)=>r.point?r.point.available!==false:!!r.clip&&r.clip.available!==false;
const countShots=(list:Item[])=>list.reduce((sum,r)=>sum+(r.point?.shots??0),0);
const highlights=(r:Item)=>r.labels.map(l=>l.kind+(l.player?' · '+name(l.player):'')).join(' / ');

type Option=[string,string];
function Picker({label,icon,items,value,change}:{label:string,icon:ReactNode,items:Option[],value:string,change:(value:string)=>void}){
  const active=items.find(([key])=>key===value);
  return <label className="bvSelect" data-active={!!value}>{icon}<span>{active?.[1]||value}</span><ChevronDown/>
    <select value={value} aria-label={label} onChange={e=>change(e.currentTarget.value)}>
      {!active&&<option value={value}>{value}</option>}
      {items.map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select>
  </label>;
}

export default function Library({events,catalogs,liveId,editing,onManage,onUpdate,notice,loading,onTag,onFavorite,tools}:Props){
  const [params,setParams]=useSearchParams();
  const navigate=useNavigate();
  const location=useLocation();
  const [expanded,expand]=useState('');
  const [limit,setLimit]=useState(30);
  const trigger=useRef('');
  const scroll=useRef(0);
  const wasWatching=useRef(false);
  const all=useMemo(()=>assemble(events,catalogs),[events,catalogs]);
  const byId=useMemo(()=>new Map(all.map(item=>[item.id,item])),[all]);
  const player=params.get('player')?.trim().toLowerCase()||'';
  const event=Number(params.get('event'))||undefined;
  const month=params.get('month')||'';
  const day=params.get('day')||'';
  const queryTag=params.get('tag')||'';
  const tag=tagOptions.find(pair=>pair.some(v=>v.toLowerCase()===queryTag.toLowerCase()))?.[0]||queryTag;
  const longest=params.get('sort')==='longest';
  const tab:Tab=params.get('tab')==='analytics'?'analytics':params.get('tab')==='highlights'||tag?'highlights':'replays';
  const highlightsOnly=tab==='highlights'||tab==='analytics'&&params.get('scope')==='highlights';
  const filter:Filter={player,event,day,month,tag,longest,highlights:highlightsOnly};
  const filtered=!!(player||event||day||month||tag||longest||tab==='analytics'&&highlightsOnly);
  const dateList=unique(all.map(r=>r.event.day)).sort().reverse();
  const months=unique(dateList.map(d=>d.slice(0,7)));
  const players=unique(all.flatMap(r=>[...r.game.team1,...r.game.team2]).map(n=>n.trim().toLowerCase())).sort();
  const labels=[...tagOptions,...unique(all.flatMap(r=>r.labels.map(l=>l.kind))).filter(k=>!tagOptions.some(([key])=>k===key)).map(k=>[k,k])];
  const tagged=selectItems(all,{...filter,tag:'',highlights:true});
  const count=(k:string)=>tagged.filter(r=>k==='Saved'?r.point?.saved:r.labels.some(l=>l.kind===k)).length;
  const rows=selectItems(all,filter);
  const games=gamesOf(rows);
  const sessions=group(rows,r=>r.event.day);
  const eligible=rows.filter(playable);
  const individual=highlightsOnly||!!tag||longest;
  const counted=rows.filter(r=>r.point?.shots!=null);
  const peak=selectItems(all,{...filter,longest:true})[0];
  const selectedEvent=events.find(e=>e.id===event);
  const tagTitle=labels.find(([k])=>tag===k)?.[1]||tag;
  const heading=tagTitle||(highlightsOnly?'Highlights':longest?'Longest rallies':player?name(player)+' on court':'Game days');
  const pointTotal=rows.filter(r=>r.point).length;
  const summary=individual?quantity(rows.length,pointTotal===rows.length?'rally':'moment'):
    quantity(games.length,'game')+(pointTotal?' · '+quantity(pointTotal,'rally'):'');
  const stateQueue:Queue|undefined=location.state?.visionQueue;
  const watch=params.get('watch');
  const ids=stateQueue?.first===watch&&Array.isArray(stateQueue.ids)?stateQueue.ids:undefined;
  const playlist=useMemo(()=>{
    if(!watch)return [];
    if(!ids){
      const selected=byId.get(watch);
      if(!selected||!playable(selected))return [];
      // A copied link should still allow skipping within the selected game.
      return selected.point ? all.filter(r=>r.point&&r.game.sgid===selected.game.sgid&&playable(r)) : [selected];
    }
    return ids.map(id=>byId.get(id)).filter((item):item is Item=>!!item&&playable(item));
  },[byId,watch,ids,all]);
  const position=playlist.findIndex(row=>row.id===watch);
  const watching=position>=0;
  const requestedTag=params.get('edit')==='tags'&&watching?playlist[position]:undefined;
  useLayoutEffect(()=>{
    if(requestedTag?.point){
      const q=new URLSearchParams(params);q.delete('edit');
      setParams(q,{replace:true,state:location.state});
      onTag(requestedTag);
    }
  },[requestedTag?.id]);
  useLayoutEffect(()=>{
    if(watching&&!wasWatching.current)window.scrollTo(0,0);
    if(!watching&&wasWatching.current){
      window.scrollTo(0,scroll.current);
      const button=Array.from(document.querySelectorAll<HTMLButtonElement>('.bv [data-return]')).find(el=>el.dataset.return===trigger.current);
      (button??document.querySelector<HTMLButtonElement>('.bvNav [aria-pressed=true]'))?.focus({preventScroll:true});
    }
    wasWatching.current=watching;
  },[watching]);

  function change(next:Filter={},target:Tab=tab,clear=false){
    const f=clear?{}:{...filter,...next};
    const q=new URLSearchParams();
    for(const key of ['month','day','event','player','tag'] as const)if(f[key])q.set(key,String(f[key]));
    if(f.longest)q.set('sort','longest');
    if(target!=='replays')q.set('tab',target);
    if(target==='analytics'&&f.highlights&&!f.tag)q.set('scope','highlights');
    if(q.toString()===params.toString())return;
    expand('');setLimit(30);setParams(q);
  }
  function selectTab(key:Tab){
    if(tab===key)return;
    if(key==='replays')change({tag:'',highlights:false,longest:false},key);
    else change({},key);
  }
  function selectTag(value:string){
    change({tag:value,highlights:!!value||highlightsOnly},tab==='analytics'?tab:'highlights');
  }
  function start(list:Item[],item=list.find(playable)){
    if(!item||!playable(item))return;
    scroll.current=window.scrollY;
    trigger.current=(document.activeElement as HTMLElement)?.dataset?.return||'';
    const q=new URLSearchParams(params);
    q.set('watch',item.id);
    setParams(q,{state:{visionQueue:{ids:list.filter(playable).map(row=>row.id),first:item.id}}});
  }
  function close(){
    if(ids)navigate(-1);
    else {const q=new URLSearchParams(params);q.delete('watch');setParams(q,{replace:true})}
  }
  function moment(r:Item,list:Item[],rank?:number){
    const label=r.point?'Rally '+r.point.rally:time(r.at??0);
    const tags=highlights(r);
    return <button key={r.id} className="bvMoment" data-return={r.id} disabled={!playable(r)} onClick={()=>start(list,r)}>
      <span className="bvOrdinal">{rank?'#'+rank:<Play fill="currentColor"/>}</span>
      <span className="bvMomentText"><strong>{rank||individual?'G'+r.game.number+' · ':''}{label}</strong>
        {tags&&<span className="bvTagLine">{tags}</span>}
        {individual&&<small>{date(r.event.day,true)} · {matchup(r.game)}</small>}
      </span>
      <span className="bvLength">{!playable(r)?'Unavailable':r.point?r.point.shots!=null?quantity(r.point.shots,'shot'):'Partial':'Clip'}
        {r.point&&<small>{r.point.seconds.toFixed(1)}s</small>}
      </span>
    </button>;
  }
  if(watching)return <div className="bvScreen"><FootagePlayer key={location.key} items={playlist} initial={position} editing={editing||!!requestedTag} close={close} onTag={onTag} onFavorite={onFavorite}/></div>;
  return <div className="bv">
    <header className="bvMast">
      <h1>BAR<span>n</span> Vision</h1>
      {liveId&&<Link className="bvLive" to={'/events/'+liveId}><Radio/>Live game</Link>}
      {onManage&&<Link className="bvMinor" to={onManage}>Manage recordings</Link>}
    </header>
    {tools}
    <nav className="bvNav" aria-label="BARn Vision">
      {tabs.map(([key,label,Icon])=><button key={key} aria-pressed={tab===key} onClick={()=>selectTab(key)}><Icon/>{label}</button>)}
    </nav>
    <section className="bvFilters" aria-label="Find footage">
      <Picker label="Month" value={month} icon={<CalendarDays/>} items={[['','All months'],...months.map(m=>[m,date(m)] as Option)]}
        change={m=>change({month:m,day:'',event:undefined})}/>
      <Picker label="Day" value={day||selectedEvent?.day||''} icon={<CalendarDays/>} items={[['','All days'],...dateList.filter(d=>d.startsWith(month)).map(d=>[d,date(d,true)] as Option)]}
        change={d=>change({day:d,event:undefined})}/>
      <Picker label="Player on court" value={player} icon={<Users/>} items={[['','All players'],...players.map(p=>[p,name(p)] as Option)]}
        change={p=>change({player:p})}/>
      <Picker label="Tag" value={tag} icon={<Tag/>} items={[['',highlightsOnly?'All highlights':'All tags'],...labels.map(([key,label])=>[key,label+' ('+count(key)+')'] as Option)]}
        change={selectTag}/>
    </section>
    <div className="bvOptions">
      {tab!=='analytics'&&<button className="bvSort" aria-pressed={longest} onClick={()=>change({longest:!longest})}><ArrowDownWideNarrow/>Longest rallies</button>}
      {tab==='analytics'&&highlightsOnly&&!tag&&<button className="bvLimit" onClick={()=>change({highlights:false})}>Highlights only <X/></button>}
      {tab==='analytics'&&longest&&<button className="bvLimit" onClick={()=>change({longest:false})}>Counted rallies <X/></button>}
      {event&&<button className="bvLimit" onClick={()=>change({event:undefined})}>Session {event} <X/></button>}
      {filtered&&<button className="bvClear" onClick={()=>change({},'replays',true)}>Clear filters</button>}
    </div>
    {notice&&<div className="bvCall" role="alert">{notice} {onUpdate&&<button onClick={onUpdate}>Retry</button>}</div>}
    {watch&&!loading&&<div className="bvCall" role="status">This replay is unavailable. <button onClick={close}>Back to results</button></div>}
    {loading&&!rows.length?<p role="status" className="bvCall">Loading footage…</p>:!rows.length?<section className="bvZero">
      <Film/><h2>{longest?'No counted rallies':tag?'No '+tagTitle.toLowerCase():highlightsOnly?'No highlights yet':'No matching footage'}</h2>
      <p>{longest?'Only rallies with a shot count can be ranked.':tag==='Saved'?'Use the bookmark in the player to save a rally.':filtered?'Try a different day, player or tag.':highlightsOnly?'Tag a rally in the player to add it here.':'Recorded games will appear here.'}</p>
      {tab!=='replays'&&!filtered&&<button className="bvPrimary" onClick={()=>change({},'replays',true)}>Browse games</button>}
    </section>:tab==='analytics'?<section className="bvStats">
      <h2>{tagTitle||'Video analytics'}{player?' · '+name(player)+' on court':''}</h2>
      <div className="bvFigures">
        {[[games.length,'Games'],[counted.length,'Counted rallies'],[countShots(counted).toLocaleString('en-US'),'Shots'],[peak?.point?.shots??'—','Longest by shots']].map(([n,l])=><div key={l}><b>{n}</b><span>{l}</span></div>)}
      </div>
      <p>Shots include everyone on court. Full games without rally counts and partial points are excluded from shot totals.</p>
      {peak&&playable(peak)&&<button className="bvPrimary" data-return="peak" onClick={()=>start([peak])}><Trophy/>Watch longest rally</button>}
      {!tag&&tagged.length>0&&<div className="bvBreakdown"><h3>Highlights by tag</h3>
        {labels.filter(([key])=>count(key)>0).map(([key,label])=><button key={key} onClick={()=>change({tag:key},'highlights')}>{label}<b>{count(key)}</b><Play/></button>)}
      </div>}
      {tag&&<button className="bvMinor" onClick={()=>change({},'highlights')}>See matching highlights</button>}
      <Link className="bvMinor" to="/player-analytics">BARnalytics</Link>
    </section>:<>
      <div className="bvHeading">
        <div aria-live="polite"><h2>{heading}</h2><p>{summary}{individual&&player?' · '+name(player)+' on court':''}</p></div>
        {eligible.length>0&&<button className="bvPrimary" data-return="all" onClick={()=>start(rows)}><Play fill="currentColor"/>{eligible.length===rows.length?'Play all':'Play available'}</button>}
      </div>
      {longest&&<p className="bvHint">Most shots first. Longer rallies win ties.</p>}
      {eligible.length<rows.length&&<p className="bvHint">Some recordings are unavailable. Playback skips them.</p>}
      {individual?<div className="bvList">
        {rows.slice(0,limit).map((row,i)=>moment(row,rows,longest?i+1:undefined))}
        {rows.length>limit&&<button className="bvMore" onClick={()=>setLimit(limit+30)}>Show more · {rows.length-limit} remaining</button>}
      </div>:sessions.map(items=>{
        const e=items[0].event;
        const grouped=gamesOf(items);
        const points=items.filter(row=>row.point).length;
        return <section className="bvDay" key={e.day}>
          <header className="bvBanner">
            <div><h3>{date(e.day)}</h3><p>{quantity(grouped.length,'game')}{points?' · '+quantity(points,'rally')+' · '+quantity(countShots(items),'shot'):' · Full recordings'}</p></div>
            {sessions.length>1&&items.some(playable)&&<button className="bvWatchDay" data-return={'day'+e.id} aria-label={'Play session '+date(e.day)} onClick={()=>start(items)}><Play fill="currentColor"/>Play day</button>}
          </header>
          {grouped.map(list=>{
            const row=list[0],g=row.game;
            const open=expanded===row.id;
            const ready=list.some(playable);
            const title=matchup(g);
            return <div key={row.id} className="bvGame">
              <div className="bvGameRow">
                <button className="bvGameMain" data-return={row.id} onClick={()=>start(list)} disabled={!ready} aria-label={(ready?'Play':'Unavailable')+' Game '+g.number+' · '+title}>
                  <span className="bvG">G{g.number}</span>
                  <span className="bvTeams"><strong>{title}</strong>
                    <small>{!ready?'Unavailable':row.point?quantity(list.length,'rally')+' · '+time(list.reduce((t,r)=>t+r.point!.seconds,0)):
                      (row.clip?.interrupted?'Partial recording':'Full recording')+(row.clip?.duration_ms?' · '+time(row.clip.duration_ms/1000):'')}</small>
                  </span>
                  {g.team1score!=null&&g.team2score!=null&&<span className="bvScore">{g.team1score}–{g.team2score}</span>}
                  {ready&&<span className="bvPlay"><Play fill="currentColor"/></span>}
                </button>
                {row.point&&<button className="bvExpand" aria-label={(open?'Hide':'Show')+' Game '+g.number+' rallies'} aria-expanded={open} onClick={()=>expand(open?'':row.id)}><ChevronDown/></button>}
              </div>
              {open&&<div className="bvSub">{list.map(point=>moment(point,list))}</div>}
            </div>;
          })}
        </section>;
      })}
    </>}
  </div>;
}
