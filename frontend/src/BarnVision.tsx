import {useEffect,useMemo,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {Radio,Camera,Film,ChartNoAxesCombined,Copy,Video,RefreshCw} from 'lucide-react';
import {useAuth} from './context/AuthContext';
import {useApi} from './hooks/useApi';
import type {Game} from './types';

const site='https://barn-court-cam.feynylon16.chatgpt.site';
const tz='America/Chicago';
const day=new Intl.DateTimeFormat('en-US',{timeZone:tz,month:'short',day:'numeric',year:'numeric'});
const tabs=[{id:'live',label:'Live',icon:Radio},{id:'cameras',label:'Cameras',icon:Camera},{id:'footage',label:'Game Footage',icon:Film},{id:'analytics',label:'Video Analytics',icon:ChartNoAxesCombined}] as const;
type Tab=typeof tabs[number]['id'];
type Cam={device:string,name:string,state:string,online:boolean,primary:boolean,label:string,detail:string,sgid:number|null,seen?:string};
type Clip={clip:string,sgid:number,status:string,camera_name:string|null,video_start:number,duration_ms?:number|null,interrupted?:boolean};
type Status={paired:boolean,online:boolean,state:string,detail:string,clips:Clip[],cameras:Cam[]};
type Sub={sgid:number,team1:string[],team2:string[],status:string,team1score:number|null,team2score:number|null,startedat:string|null,endedat:string|null};
type Marker={marker:string,sgid:number,player:string|null,kind:string,tapped:number,video:number|null};
const gameFinished=(g:Sub)=>!!g.endedat||g.status==='completed'||g.team1score!=null&&g.team2score!=null;
const clipWarning=(c:Clip,g:Sub)=>{if(c.interrupted)return 'Interrupted recording — check the partial clip.';if(gameFinished(g)&&c.status==='recording')return 'Recording not confirmed saved — check camera.';if(c.duration_ms==null)return '';const elapsed=Date.parse(g.endedat||'')-Date.parse(g.startedat||'');if(c.duration_ms<60000)return 'Short clip — check for missing footage.';if(elapsed>120000&&c.duration_ms<elapsed*.7)return 'Possible incomplete clip — shorter than game clock.';return '';};
const cameraState=(c:Cam)=>!c.online?'Offline':c.state==='ready'?'Ready':c.state==='recording'?'Recording':c.state==='saving'?'Saving':c.state==='error'?'Needs attention':'Waiting';
const watchUrl=(tab:Tab,event:string,clip?:Clip,at?:number)=>site+'/?'+new URLSearchParams({role:'vision',tab,...(event?{event}:{}),...(clip?{clip:clip.clip}:{}),...(at!==undefined?{at:String(at)}:{})}).toString();
const stamp=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
const timestamp=(m:Marker,c:Clip)=>Number.isFinite(m.tapped)&&Number.isFinite(c.video_start)?Math.max(0,(m.tapped-c.video_start)/1000):null;

export default function BarnVision(){
 const {username,isAdmin,apiFetch}=useAuth();
 const {data:raw,error:eventsError,refetch}=useApi<Game[]>('/api/games?username='+encodeURIComponent(username||''));
 const [params,setParams]=useSearchParams();
 const tab=(tabs.some(t=>t.id===params.get('tab'))?params.get('tab'):'live') as Tab;
 const events=useMemo(()=> (raw||[]).map(g=>({id:String(g.gid??g.GID??''),status:g.status??g.Status,place:g.location??g.Location,host:(g as Game & {createdby?:string,CreatedBy?:string}).createdby??(g as Game & {CreatedBy?:string}).CreatedBy,date:new Date(g.gametime??g.GameTime??0)})).filter(e=>e.id&&Number.isFinite(+e.date)).sort((a,b)=>+b.date-+a.date),[raw]);
 const selected=events.find(e=>e.id===params.get('event'))||events.find(e=>e.status==='in_progress')||events.find(e=>day.format(e.date)===day.format(new Date()))||events.find(e=>e.status==='completed')||events[0];
 const id=selected?.id||'';
 const canManage=isAdmin||!!selected?.host&&selected.host.toLowerCase()===(username||'').toLowerCase();
 const [status,setStatus]=useState<Status|null>(null),[games,setGames]=useState<Sub[]>([]),[markers,setMarkers]=useState<Marker[]>([]),[error,setError]=useState(''),[pairError,setPairError]=useState(''),[pairLink,setPairLink]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false),[filter,setFilter]=useState(''),[angle,setAngle]=useState(''),[gameFilter,setGameFilter]=useState('');
 
 const setTab=(t:Tab)=>setParams(p=>{const n=new URLSearchParams(p);n.set('tab',t);if(id)n.set('event',id);return n;},{replace:true});
 useEffect(()=>{const tick=setInterval(()=>{if(!document.hidden)refetch();},15000);return()=>clearInterval(tick);},[refetch]);
 useEffect(()=>{
  setStatus(null);setGames([]);setMarkers([]);setFilter('');setAngle('');setGameFilter('');setError('');setPairError('');setCopied(false);
  try{setPairLink(id?sessionStorage.getItem('barn-vision-pair:'+id)||'':'')}catch{setPairLink('')}
  if(!id)return;let active=true,working=false;
  async function poll(){if(working||document.hidden)return;working=true;try{
   const results=await Promise.allSettled([apiFetch<Status>('/api/games/'+id+'/vision/status'),apiFetch<Sub[]>('/api/games/'+id+'/subgames'),apiFetch<{rows:Marker[]}>('/api/games/'+id+'/markers')]);
   if(!active)return;
   if(results[0].status==='fulfilled')setStatus(results[0].value);else setStatus(null);
   if(results[1].status==='fulfilled')setGames(results[1].value);
   if(results[2].status==='fulfilled')setMarkers(results[2].value.rows);
   setError(results.some(r=>r.status==='rejected')?'Some session data is unavailable. Retrying…':'');
  }finally{working=false}}
  void poll();const tick=setInterval(poll,3500);return()=>{active=false;clearInterval(tick)};
 },[id,apiFetch]);
 const cams=status?.cameras||[],clips=status?.clips||[],recording=cams.filter(c=>c.online&&c.state==='recording').length,online=cams.filter(c=>c.online).length,verified=clips.filter(c=>c.status==='verified').length;
 const missing=games.filter(g=>gameFinished(g)&&!clips.some(c=>c.sgid===g.sgid&&['local','uploading','verified'].includes(c.status)));
 const current=games.find(g=>g.status==='in_progress');
 const activePair=!!status?.paired;
 async function pair(){
  if(!id||busy||!canManage)return;if(activePair&&!window.confirm('Reset pairing? Every camera will need the new link. Use the existing link to add another phone.'))return;
  setBusy(true);setPairError('');setCopied(false);
  try{const r=await apiFetch<{token:string}>('/api/games/'+id+'/vision/pair',{method:'POST'});const link=site+'/?role=live&event='+encodeURIComponent(id)+'#pair='+encodeURIComponent(r.token);setPairLink(link);try{sessionStorage.setItem('barn-vision-pair:'+id,link)}catch{};void refetch();}
  catch(e){setPairError(e instanceof Error?e.message:'Unable to pair. Ask the event host or admin.')}finally{setBusy(false)}
 }
 const matching=games.filter(g=>(!filter||[...g.team1,...g.team2].some(n=>n.toLowerCase().includes(filter.toLowerCase())))&&(!gameFilter||String(g.sgid)===gameFilter)&&(!angle||clips.some(c=>c.sgid===g.sgid&&c.camera_name===angle)));
 const angles=[...new Set(clips.map(c=>c.camera_name).filter((x):x is string=>!!x))].sort();
 const counts=markers.reduce<Record<string,number>>((acc,m)=>{acc[m.kind]=(acc[m.kind]||0)+1;return acc;},{});
 return <div className="bv-page">
 <style>{`
 .bv-page {max-width:1120px;margin:auto;min-width:0}.bv-page h1{margin-bottom:12px}.bv-page h2{font-size:1.15rem;margin:0 0 9px}.bv-page p{margin:7px 0}.bv-page .bv-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin:16px 0 18px}.bv-page .bv-tabs button{min-height:58px;display:flex;align-items:center;justify-content:center;gap:7px;border:1px solid #b8c2b8;border-radius:10px;background:var(--white,#fff);color:#253b32;font:inherit;font-size:14px;font-weight:700;padding:8px 5px;cursor:pointer}.bv-page .bv-tabs button[aria-pressed=true]{background:#244537;color:white;border-color:#244537}.bv-page .bv-tabs svg{flex:none}.bv-page .bv-panel{display:grid;gap:12px}.bv-page .bv-card{padding:16px;min-width:0}.bv-page .bv-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.bv-page .bv-kpi{padding:12px;border:1px solid #d4dbd1;border-radius:11px;background:#f5f8f2;color:#223a2e}.bv-page .bv-kpi b{display:block;font-size:1.55rem;line-height:1.2}.bv-page .bv-kpi span{font-size:13px}.bv-page .bv-flex{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.bv-page .bv-line{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.bv-page .bv-row{border-top:1px solid #d4dbd1;padding:10px 0}.bv-page .bv-label{font-weight:650;font-size:14px;display:grid;gap:5px;min-width:0}.bv-page select,.bv-page input{font:inherit;min-height:46px;border:1px solid #aab9ac;border-radius:8px;padding:9px 10px;width:100%;color:inherit;background:var(--white,#fff);box-sizing:border-box}.bv-page .bv-filter{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.bv-page .btn{min-height:44px;white-space:normal;text-align:center;display:inline-flex;gap:6px;justify-content:center;align-items:center}.bv-page .bv-big{width:100%;min-height:60px;display:flex;font-size:17px}.bv-page .bv-match{padding:17px;background:#244537;color:#fff;border-radius:12px}.bv-page .bv-match p{color:#d4e4d1}.bv-page .bv-markers{display:flex;flex-wrap:wrap;gap:6px}.bv-page .bv-markers a{font-size:13px}.bv-page .bv-note{font-size:14px;color:var(--text-muted,#526058)}.bv-page .bv-count{background:#edf3ea;border-radius:8px;padding:8px 12px}.bv-page .bv-status{font-size:13px;font-weight:750}.bv-page .bv-status[data-online=true]{color:#21603b}.bv-page .bv-status[data-online=false]{color:#805c35}.bv-page .bv-camera-name{overflow-wrap:anywhere}.bv-page .bv-game{display:grid;gap:7px}.bv-page .bv-clip{border:1px solid #d4dbd1;border-radius:10px;padding:11px;display:grid;gap:6px}.bv-page .bv-titlebar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.bv-page .bv-link{overflow-wrap:anywhere}.bv-page .bv-empty{padding:25px 14px;text-align:center}.bv-page .bv-empty svg{color:#39684a}.bv-page .bv-alert{padding:10px;background:#fff1dc;color:#6c4622;border-radius:8px}.bv-page .bv-kpi span{display:block}
 @media(max-width:620px){.bv-page .bv-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.bv-page .bv-tabs button{min-height:52px;font-size:15px}.bv-page .bv-filter{grid-template-columns:1fr}.bv-page .bv-card{padding:12px}.bv-page .bv-summary{gap:5px}.bv-page .bv-kpi{padding:9px}.bv-page .bv-kpi span{font-size:12px}.bv-page .bv-flex>.btn{flex:1 1 auto}.bv-page .bv-titlebar h1{margin-bottom:0}}
 `}</style>
 <div className="bv-titlebar"><h1 className="page-title">BARn Vision</h1><div className="bv-flex">{isAdmin&&<a className="btn btn-primary" href={site+'/?mode=training&role=remote'}>Model training</a>}<Link to={id?'/events/'+id:'/gameday'} className="btn btn-secondary">Gameday</Link></div></div>
 <nav className="bv-tabs" aria-label="BARn Vision">{tabs.map(t=><button key={t.id} aria-pressed={tab===t.id} onClick={()=>setTab(t.id)}><t.icon size={20}/>{t.label}</button>)}</nav>
 <label className="bv-label">Session<select aria-label="Session" value={id} onChange={e=>setParams({tab,event:e.target.value},{replace:true})}><option value="" disabled>{raw?'Choose a session':'Loading sessions…'}</option>{events.map(e=><option key={e.id} value={e.id}>{day.format(e.date)} · {e.status==='in_progress'?'LIVE':e.status==='completed'?'Finished':'Scheduled'} · {e.place}</option>)}</select></label>
 {eventsError&&<p role="alert" className="bv-alert">{eventsError}</p>}{error&&<p className="bv-alert" role="status">{error}</p>}
 <div className="bv-panel" style={{marginTop:12}}>
 {tab==='live'&&<>
 <div className="bv-summary"><div className="bv-kpi"><b>{status?online:'—'}</b><span>Cameras online</span></div><div className="bv-kpi"><b>{status?recording:'—'}</b><span>Recording</span></div><div className="bv-kpi"><b>{status?verified:'—'}</b><span>Saved clips</span></div></div>
 {current?<section className="bv-match"><p>PLAYING NOW · Game {games.indexOf(current)+1}</p><h2>{current.team1.join(' & ')} vs {current.team2.join(' & ')}</h2></section>:<section className="card bv-card"><h2>{selected?.status==='completed'?'Session finished':'Waiting for a game'}</h2><p>Recording starts only after court positions are confirmed.</p></section>}
 <section className="card bv-card"><h2>Live camera feeds</h2><p>Open the private multi-camera viewer to watch every angle or enlarge one camera.</p><a className="btn btn-primary bv-big" href={watchUrl('live',id)}><Video size={22}/> Watch live</a><p className="bv-note">Viewing does not control or interrupt the recording. Viewing the private recording library requires authorized camera-site access.</p></section>
 <section className="card bv-card"><h2>Camera status</h2>{cams.length?cams.map(c=><div className="bv-row bv-line" key={c.device}><strong className="bv-camera-name">{c.name}{c.primary?' · Main clock':''}</strong><span className="bv-status" data-online={c.online}>{cameraState(c)}</span></div>):<p>No cameras connected to this session.</p>}<button className="btn btn-secondary" onClick={()=>setTab('cameras')}>Manage cameras</button></section>
 </>}
 {tab==='cameras'&&<>
 <section className="card bv-card"><div className="bv-line"><h2>Recording cameras</h2><span>{online} online · {cams.length}/6 paired</span></div>
 {cams.length?cams.map(c=><div className="bv-row" key={c.device}><div className="bv-line"><strong className="bv-camera-name">{c.name}</strong><span className="bv-status" data-online={c.online}>{cameraState(c)}</span></div><p className="bv-note">{c.primary?'Main clock · ':''}{c.label||'Quality not reported'}{c.detail?' · '+c.detail:''}</p>{!c.online&&selected?.status==='in_progress'&&<p role="alert" className="bv-alert">Camera offline — check power, Wi-Fi or Bluetooth.</p>}{c.seen&&<small>Last seen {new Date(c.seen).toLocaleTimeString('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit',second:'2-digit'})} CT</small>}</div>):<p>Pair your first camera to get started.</p>}</section>
 {canManage&&<section className="card bv-card"><h2>Add a phone</h2><p>Open the same private pairing link on each iPhone, name the angle and tap Enable camera. Select lens and zoom on the recording phone.</p>
 {pairLink&&activePair&&<div className="bv-flex"><a className="btn btn-primary" href={pairLink} target="_blank" rel="noreferrer">Open camera</a><button className="btn btn-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(pairLink);setCopied(true)}catch{setPairError('Copy the link from the Open camera button.')}}}><Copy size={17}/>{copied?'Copied':'Copy pairing link'}</button>{typeof navigator.share==='function'&&<button className="btn btn-secondary" onClick={()=>void navigator.share({title:'BARn Vision camera setup',url:pairLink}).catch(()=>{})}>Share link</button>}</div>}
 {activePair&&!pairLink&&<p className="bv-note">Already paired. Copy the existing link from a paired phone or reset pairing between games.</p>}
 <button className="btn btn-secondary" style={{marginTop:8}} disabled={busy||!id||selected?.status==='completed'||cams.some(c=>c.online&&['recording','saving'].includes(c.state))} onClick={()=>void pair()}>{busy?'Preparing…':activePair?'Reset pairing':'Pair cameras'}</button>
 {pairError&&<p role="alert" className="bv-alert">{pairError}</p>}<p className="bv-note">Pairing is available to the host or admin. Resetting invalidates all existing links, not saved recordings.</p></section>}
 {canManage&&<section className="card bv-card"><h2>DJI Action 5 Pro</h2><p>Connect the selected session directly from this Bluetooth-capable Android tablet. Automatic recording arms when the camera and scorebook are ready. No pairing reset needed.</p><div className="bv-flex"><button className="btn btn-primary" disabled={!id||selected?.status==='completed'} onClick={()=>window.dispatchEvent(new CustomEvent('barn-dji-setup',{detail:{event:Number(id)}}))}>Connect DJI to session</button><button className="btn btn-secondary" onClick={()=>window.dispatchEvent(new CustomEvent('barn-dji-setup',{detail:{}}))}>Camera controls / test</button></div><p className="bv-note">Keep the DJI plugged into power and this tablet awake. Minimize controls to keep scoring. Footage remains on the DJI until transferred.</p></section>}
 <section className="card bv-card"><h2>Before play</h2><ul><li>Connect phones to barn Wi-Fi and power.</li><li>Set each angle to show the whole court, ideally landscape and 720p/60 FPS if supported.</li><li>Keep each recording page open with the screen awake.</li><li>Check the Live tab before confirming court positions.</li></ul>{isAdmin&&<Link className="btn btn-secondary" to="/practice">Open test games</Link>}</section>
 </>}
 {tab==='footage'&&<>
 {status&&missing.length>0&&<p className="bv-alert" role="alert">{missing.length} completed {missing.length===1?'game has':'games have'} no confirmed saved camera footage. Check the recording devices.</p>}
 <section className="card bv-card"><div className="bv-line"><h2>Game recordings</h2><span>{verified} verified</span></div><div className="bv-filter"><label className="bv-label">Player<input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Search player"/></label><label className="bv-label">Game<select value={gameFilter} onChange={e=>setGameFilter(e.target.value)}><option value="">All games</option>{games.map((g,i)=><option key={g.sgid} value={g.sgid}>Game {i+1}</option>)}</select></label><label className="bv-label">Camera angle<select value={angle} onChange={e=>setAngle(e.target.value)}><option value="">All angles</option>{angles.map(a=><option key={a}>{a}</option>)}</select></label></div>
 <div className="bv-flex" style={{marginTop:10}}><a className="btn btn-primary" href={watchUrl('footage',id)}>Open video library</a><Link className="btn btn-secondary" to={id?'/history/'+id:'/history'}>Results</Link></div></section>
 {matching.length?matching.map(g=>{const takes=clips.filter(c=>c.sgid===g.sgid&&(!angle||c.camera_name===angle));const marks=markers.filter(m=>m.sgid===g.sgid);return <article className="card bv-card bv-game" key={g.sgid}><div className="bv-line"><strong>Game {games.indexOf(g)+1}</strong><span>{g.team1score!=null&&g.team2score!=null?g.team1score+' – '+g.team2score:g.status==='in_progress'?'Live':'Not scored'}</span></div><div>{g.team1.join(' & ')} vs {g.team2.join(' & ')}</div>
 {takes.length?takes.map(c=><div className="bv-clip" key={c.clip}><div className="bv-line"><strong>{c.camera_name||'Court camera'}</strong><small>{c.status==='verified'?'Cloud verified':c.status==='recording'?'Recording reported':c.status==='local'?'On recording device':c.status==='error'?'Transfer / recording needs attention':c.status}</small></div>{c.duration_ms!=null&&<small>Clip length {stamp(c.duration_ms/1000)}</small>}{clipWarning(c,g)&&<p role="alert" className="bv-alert">{clipWarning(c,g)}</p>}{c.status==='verified'&&<a className="btn btn-primary" href={watchUrl('footage',id,c)}>Play recording</a>}{marks.length>0&&c.status==='verified'&&<div className="bv-markers">{marks.map(m=>{const at=timestamp(m,c);return at!==null?<a key={m.marker} className="btn btn-secondary" href={watchUrl('footage',id,c,at)}>{stamp(at)} · {m.player||'All players'} · {m.kind}</a>:null})}</div>}</div>):<p className={gameFinished(g)&&status?'bv-alert':'bv-note'}>No camera clip reported for this game.</p>}
 {marks.length>0&&<details><summary>{marks.length} court events</summary>{marks.map(m=><div className="bv-row" key={m.marker}>{m.player||'All players'} · {m.kind} · {new Date(m.tapped).toLocaleTimeString('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit',second:'2-digit'})}</div>)}</details>}
 </article>}):<section className="card bv-card bv-empty"><Film size={34}/><p>No games match this session and filter.</p></section>}
 </>}
 {tab==='analytics'&&<>
 <section className="card bv-card"><h2>Video review</h2><p>Review a recorded game, identify players using the confirmed starting positions, and record or import verified shot statistics. One set of stats per game prevents counting the same rally twice from multiple angles.</p><a className="btn btn-primary bv-big" href={watchUrl('analytics',id)}><ChartNoAxesCombined size={22}/> Open video review</a><p className="bv-note">Automatic ball tracking is not connected yet. Review and imported statistics are separate from official scores and BAR ratings.</p></section>
 <div className="bv-summary"><div className="bv-kpi"><b>{games.length}</b><span>Games</span></div><div className="bv-kpi"><b>{verified}</b><span>Verified clips</span></div><div className="bv-kpi"><b>{markers.length}</b><span>Court events</span></div></div>
 <section className="card bv-card"><h2>Logged court events</h2>{Object.keys(counts).length?<div className="bv-flex">{Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([kind,n])=><span key={kind} className="bv-count">{kind}: <b>{n}</b></span>)}</div>:<p>No court events logged for this session.</p>}<button className="btn btn-secondary" style={{marginTop:12}} onClick={()=>setTab('footage')}>View timestamps</button></section>
 <section className="card bv-card"><h2>Player performance</h2><p>Official scores, partner/opponent records and BAR ratings remain on BARnalytics.</p><Link className="btn btn-secondary" to="/player-analytics">Open BARnalytics</Link></section>
 </>}
 </div></div>
}
