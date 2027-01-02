import {useEffect,useRef,useState} from 'react';
import {Settings} from 'lucide-react'
import {SetupOverlay} from '../CourtSetup'
import {cameraSignal, type CourtStatus} from '../courtStatus'
import {Link,useLocation,useNavigate} from 'react-router-dom'
import {useAuth} from '../context/AuthContext'
import {useApi} from '../hooks/useApi'
import LiveGameTimer,{OpeningCourt} from '../components/LiveGameTimer'
import TeamPickerModal from '../components/TeamPickerModal'
import ScoreEntryModal from '../components/ScoreEntryModal'
import type {SubGame} from '../types'
import type {Game as PastGame} from './analytics'
import {project} from './rotation'
import {videoClock,type CameraStatus,type VideoSync} from './videoClock'

type RemoteStatus=CameraStatus & CourtStatus
type Mark={player?:string|null,marker:string,sgid:number,kind:string,tapped:number,video:number|null,mine:boolean,removed?:boolean}
type Props={id:string,user:string,games:SubGame[],manage?:boolean,onBackedOut?:(sgid:number)=>void,chooseTeams?:()=>void,endGame?:()=>void,request:<T>(path:string,opts?:RequestInit)=>Promise<T>,exit:()=>void}
const kinds=['Body Bag','Net Cord','Outburst','Great Rally','Winner','Replay']
const colors=['#ff9476','#c5f572','#ffcb65','#8ee8db','#a3cbff','#d5bbff']
function clock(ms:number){
  const t=Math.max(0,Math.floor(ms/1000))
  return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
}
function stored<T>(key:string,fallback:T):T{
  try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}
}
const style=`
#court{position:fixed;inset:0;z-index:950;overflow:auto;overscroll-behavior:contain;background:#0c1b1d;color:white;font:16px/1.3 system-ui;font-variant-numeric:tabular-nums}
#court>section{max-width:650px;min-width:0;grid-template-columns:minmax(0,1fr);margin:auto;padding:max(10px,env(safe-area-inset-top)) 12px max(20px,env(safe-area-inset-bottom));display:grid;gap:10px}
#court .row{display:flex;align-items:center;justify-content:space-between;gap:7px;flex-wrap:wrap}
#court button,#court input{background:#233a3c;border:0;border-radius:12px;padding:9px 12px;font:700 16px system-ui;color:white;min-height:46px;touch-action:manipulation;cursor:pointer}
#court button:active{transform:scale(.95);filter:brightness(1.24)}
#court button:disabled{opacity:.48}
#court .teams{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#court .teams div{display:grid;gap:6px;min-width:0}
#court .teams button{padding:7px 4px;min-height:49px;font-size:19px;overflow-wrap:anywhere;border:2px solid #8ee8db}
#court .teams div+div button{border-color:#d5bbff}
#court button[aria-pressed=true]{background:#fff;color:#102426;border-color:#fff;box-shadow:inset 0 0 0 3px #fff}
#court .pad{display:grid;grid-template-columns:repeat(2,1fr);gap:9px}
#court .pad button{color:#102426;min-height:clamp(69px,10.7dvh,130px);font-size:clamp(18px,5vw,25px);line-height:1.1;user-select:none}
#court .pad b{display:block;font-size:clamp(25px,4.2dvh,45px)}
#court strong{font-size:24px;color:#c5f572}
#court small{color:#c2d4d5;font-size:14px}
#court details{border-top:1px solid #355254;padding:10px 0}
#court summary{padding:6px 0;font-weight:700;cursor:pointer}
#court input{max-width:100%;box-sizing:border-box}
#court .music{display:flex;gap:5px;flex-wrap:wrap}
#court .music button{flex:1;padding:8px}
#court a{color:#a2f4b5}
#court label,#court p{display:block;margin:8px 0;overflow-wrap:anywhere}
.dji-native-launch{display:none!important}
#court .court-hardware{display:flex;gap:7px;align-items:center}
#court .camera-list{display:flex;gap:6px;align-items:center;flex:1;min-width:0;flex-wrap:wrap}
#court .camera-list>div{color:#c7d9dc;padding:6px 8px;min-width:0;overflow-wrap:anywhere;background:#172e31;border:1px solid #284346;border-radius:8px;font-size:13px;line-height:1.35}
#court .camera-list b{font-weight:600;color:#f4f7f7}
#court .camera-list [data-tone=recording]{color:#ffa199}
#court .camera-list [data-tone=ready]{color:#c5f572}
#court .camera-list [data-tone=check]{color:#ffcf83}
#court .camera-list span:before{content:'●';display:inline-block;margin-right:5px;font-size:10px;vertical-align:1px}
#court .camera-list small{display:block;font-size:13px;margin-top:3px}
#court .camera-list .repair{min-height:44px;padding:6px 10px;color:#ffda90;margin:4px 0 0 4px;font-size:14px}
#court .gear{flex:none;display:grid;place-items:center;width:46px}
#court .positions{text-align:center;border-top:1px solid #355254}
#court .positions summary{min-height:40px;text-align:left}
#court .positions .opening{margin:0 auto}
#court .positions .boxes button{font-size:clamp(19px,4vw,29px)}
#court .positions .save{min-height:52px}
#court .finish{background:#513326;color:#ffdfbc}
@media(orientation:landscape) and (max-height:550px){#court .pad{grid-template-columns:repeat(3,1fr)}#court .pad button{min-height:66px}#court section{gap:5px}}
`
export default function CourtRemote({id,user,games:incoming,request,exit,manage,onBackedOut,chooseTeams,endGame}:Props){
  const test=id.startsWith('test-')
  const key='court.v1.'+id+'.'+user, url='/api/games/'+id+'/markers'
  const [now,setNow]=useState(Date.now), delta=useRef(0)
  const [sync,setSync]=useState('Connecting…')
  const [saved,setSaved]=useState<Mark[]>([])
  const [pending,setPending]=useState<Mark[]>(()=>stored(key,[]))
  const queue=useRef(pending),busy=useRef(false)
  const [warning,warn]=useState('')
  const [manual,setManual]=useState<VideoSync|null>(()=>stored(key+'.video.v2',null))
  const [seconds,setSeconds]=useState('0')
  // Prefer a server-accepted map while an older scoreboard poll is in flight.
  const [justSaved,saveMap]=useState<{id:number,map:NonNullable<SubGame['opening']>}>()
  const games=justSaved?incoming.map(g=>g.sgid===justSaved.id&&g.status==='in_progress'&&justSaved.map.version>(g.opening?.version??0)
    ?{...g,opening:justSaved.map,startedat:g.opening?.confirmedAt?g.startedat:justSaved.map.confirmedAt}:g):incoming
  const active=games.find(g=>g.status==='in_progress')
  const [setupOpen,toggleSetup]=useState(false)
  const [statusTime,setStatusTime]=useState(0)
  const [vision,setVision]=useState<RemoteStatus|null>(null)
  const confirmed=!!active?.opening?.confirmedAt&&!!active?.startedat
  const fresh=statusTime>0&&now-statusTime<10000
  const cameras=vision?.cameras??[]
  const video=videoClock(games,manual,fresh?vision:null,now+delta.current)
  const videoLabel=video.state==='ended'?(video.elapsed===null?'Video clock stopped':'Video '+clock(video.elapsed)+' · Ended'):video.state==='waiting'?'Video clock · Confirm positions':video.elapsed===null?'Sync video clock':('Video '+clock(video.elapsed)+(video.source==='auto'?' · Auto sync':' · Adjust'))
  useEffect(()=>{
    if(test)return;
    let live=true,working=false;
    async function get(){if(working)return;working=true;try{const r=await request<RemoteStatus>('/api/games/'+id+'/vision/status',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(live){setVision(r);setStatusTime(Date.now())}}catch{if(live)setStatusTime(-1)}finally{working=false}}
    void get();const t=setInterval(get,2000);return()=>{live=false;clearInterval(t)}
  },[id,test,request])
  const [pick,setPick]=useState<{game:string,player:string|null}|null>(null)
  useEffect(()=>setSeconds('0'),[active?.sgid])
  const gameKey=JSON.stringify([active?.sgid,active?.team1,active?.team2])
  const selected=pick?.game===gameKey?pick:null
  function choose(player:string|null){
    setPick(selected?.player===player?null:{game:gameKey,player})
  }
  const gameNo=(n:number)=>games.findIndex(g=>Number(g.sgid)===n)+1
  const elapsed=(m:Mark)=>clock(m.tapped-Date.parse(games.find(g=>Number(g.sgid)===m.sgid)?.startedat||'')||0)
  function persist(q:Mark[]){
    queue.current=q;setPending(q)
    try{localStorage.setItem(key,JSON.stringify(q));warn('')}catch{warn('Storage unavailable. Keep this page open until synced.')}
  }
  async function refresh(){
    if(busy.current)return
    busy.current=true
    try{
      const sent:Mark[]=[]
      let failed=false
      for(const m of queue.current.slice(0,40)){
        try{await request(url,{method:'POST',body:JSON.stringify(m)});sent.push(m)}
        catch(e){failed=true;if(!(e instanceof Error&&['Check game time','Invalid marker'].includes(e.message)))break}
      }
      const start=Date.now()
      const data=await request<{rows:Mark[],now:number}>(url)
      if(Date.now()-start<2000)delta.current=data.now-(Date.now()+start)/2
      setSaved(data.rows)
      if(sent.length)persist(queue.current.filter(m=>!sent.includes(m)))
      setSync(failed?'Upload delayed · check game time':'Connected')
    }catch{setSync('Offline · retrying')}
    finally{busy.current=false}
  }
  useEffect(()=>{
    void refresh()
    const timer=setInterval(()=>setNow(Date.now()),500),poll=setInterval(refresh,3500)
    let lock:WakeLockSentinel|undefined,stop=false
    async function wake(){
      if(!document.hidden){
        try{const l=await navigator.wakeLock.request('screen');if(stop)void l.release();else lock=l}catch{}
      }
    }
    void wake();document.addEventListener('visibilitychange',wake)
    return ()=>{stop=true;clearInterval(timer);clearInterval(poll);document.removeEventListener('visibilitychange',wake);void lock?.release()}
  },[])
  const marks=[...new Map([...saved,...pending].map(m=>[m.marker,m])).values()].filter(m=>!m.removed).sort((a,b)=>b.tapped-a.tapped)
  const current=marks.filter(m=>m.sgid===Number(active?.sgid))
  function add(kind:string){
    if(!active||!selected||!confirmed)return
    const time=Date.now()
    const tapped=Math.round(time+delta.current)
    const startAt=videoClock(games,manual,fresh?vision:null,tapped).startAt
    const m={player:selected.player,marker:crypto.randomUUID(),kind,sgid:Number(active.sgid),tapped,mine:true,video:startAt===null?null:Math.max(0,tapped-startAt),removed:false}
    setPick(null)
    persist([...queue.current,m]);navigator.vibrate?.(35);void refresh()
  }
  function undo(m:Mark){
    persist([...queue.current.filter(x=>x.marker!==m.marker),{...m,removed:true}]);void refresh()
  }
  function align(value:number|null){
    if(!active||!confirmed)return
    const sync=value===null?null:{sgid:String(active.sgid),startAt:value}
    setManual(sync)
    try{localStorage.setItem(key+'.video.v2',JSON.stringify(sync))}catch{warn('Video sync will reset on reload.')}
  }
  function download(positions=false){
    const csvName=(s:string)=>'"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"'
    const csv=positions?['Game,Game ID,Start UTC,Status,Serving end,Near left,Near right,Far left,Far right,Confirmed UTC',
      ...games.map((g,i)=>{
        const p=g.opening
        return [i+1,g.sgid,g.startedat??'',p?'Confirmed':'Unconfirmed',p?(p.nearTeam===1?'Near':'Far'):'',
          ...[...p?.near??[null,null],...p?.far??[null,null]].map(n=>csvName(n??'')),p?.confirmedAt??''].join(',')
      })].join('\r\n'):['Game,Game ID,Player,Event,UTC,Game elapsed,Video elapsed,Video milliseconds,Sync',...marks.slice().reverse().map(m=>[gameNo(m.sgid),m.sgid,csvName(m.player??""),m.kind,new Date(m.tapped).toISOString(),elapsed(m),m.video===null?'':clock(m.video),m.video??'',pending.some(p=>p.marker===m.marker)?'Pending':'Saved'].join(','))].join('\r\n')
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=(positions?'Positions-':'Court-')+id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  const last=current[0]
  return <div id="court"><style>{style}</style><section>
    <div className="row"><button onClick={exit}>{test?'‹ Tests':'‹ Event'}</button><b>{test?<span style={{color:'#ffcb65'}}>TEST · Remote</span>:'Court Remote'}</b><strong>{confirmed&&active?.startedat?clock(now+delta.current-Date.parse(active.startedat)):'—'}</strong></div>
    <div className="row"><small>{active?'Game '+gameNo(Number(active.sgid)):'Waiting for a game to start'}</small>
    <small>{sync}{pending.length?' · '+pending.length+' pending':''}</small></div>
    {!test&&<>
      <div className="court-hardware">
        <div role="status" className="camera-list" aria-label="Camera status">
          {!fresh?<small>{statusTime===0?'Checking cameras…':'Camera status unavailable. Check each camera.'}</small>:!cameras.length?<small>No cameras connected. You can still play and score.</small>:cameras.map(c=>{
            const signal=cameraSignal(c,confirmed?active?.sgid:undefined)
            const dji=c.transport==='dji'
            return <div key={c.device} data-tone={signal.tone} title={[c.label,c.detail].filter(Boolean).join(' · ')}>
              <span><b>{c.name}</b> · {signal.label}</span>
              {c.online&&c.state==='error'&&c.detail&&<small>{c.detail}</small>}
              {manage&&signal.repair&&<button className="repair" type="button" aria-label={'Reconnect '+c.name}
                onClick={()=>dji?window.dispatchEvent(new CustomEvent('barn-dji-setup',{detail:{event:Number(id),device:c.device}})):toggleSetup(true)}>
                Reconnect
              </button>}
            </div>
          })}
        </div>
        {manage&&<button type="button" className="gear" aria-label="Court Setup" aria-haspopup="dialog" title="Court Setup" onClick={()=>toggleSetup(true)}>
          <Settings size={21}/>
        </button>}
      </div>
      {manage&&setupOpen&&<SetupOverlay id={id} status={fresh?vision:statusTime===0?undefined:null} source="Court Remote" returnToGame={()=>toggleSetup(false)}/>}
      {!active&&chooseTeams&&<button onClick={chooseTeams}>Choose teams for next game</button>}
      {active&&manage&&<details className="positions" key={active.sgid} open={!confirmed}>
        <summary>{confirmed?'Review or correct positions':'Set positions · use the main camera view'}</summary>
        <small>{confirmed?'Corrections keep the same recording.':'Confirm once to start the clock and all ready cameras. Check each camera before serving.'}</small>
        <OpeningCourt record onBackedOut={onBackedOut} subGame={active} eventId={id} apiFetch={request} canPosition onConfirmed={()=>toggleSetup(false)}
          onSaved={map=>saveMap({id:active.sgid,map})}/>
      </details>}
      {confirmed&&endGame&&<button className="finish" onClick={endGame}>End game · save score to stop cameras</button>}
    </>}
    {active&&!confirmed&&!manage&&<small>Waiting for starting positions to be confirmed.</small>}
    {warning&&<b role="alert">{warning}</b>}
    {active&&<>
      <div className="teams">{[active.team1,active.team2].map((team,i)=><div key={i}>
        <small>TEAM {i?'B':'A'}</small>
        {team.map(name=><button key={name} aria-pressed={selected?.player===name} onClick={()=>choose(name)}>{name}</button>)}
      </div>)}</div>
      <div className="row"><b aria-live="polite">{selected?'2 · '+(selected.player??'All players')+' — tap action':'1 · Tap a player'}</b>
        <button aria-pressed={selected?.player===null} onClick={()=>choose(null)}>All players</button></div>
    </>}
    <div className="pad">{kinds.map((k,n)=><button key={k} disabled={!active||!selected||!confirmed} style={{background:colors[n]}} onClick={()=>add(k)}>{k}<b>{current.filter(m=>m.kind===k).length}</b></button>)}</div>
    <div className="row"><span aria-live="polite">{last?(last.player?last.player+' · ':'')+last.kind+' · '+(last.video===null?'Game '+elapsed(last):'Video '+clock(last.video)):'No taps yet'}</span><button disabled={!last?.mine} onClick={()=>undo(last)}>Undo</button></div>
    {!test&&<Spotify id={id} user={user}/>}
    <details><summary>{videoLabel}</summary>
    <p>{!active?'Video time is stopped. The next game gets its own clock.':!confirmed?'Confirm the starting positions before syncing.':video.source==='auto'?'BARn Vision is automatically syncing this game.':'Enter the elapsed seconds on your camera and tap Sync. Use 0 when you start recording. Manual sync applies only to this game.'}</p>
    <div className="row"><input aria-label="Video seconds" style={{width:92}} inputMode="numeric" value={seconds} disabled={!confirmed||video.source==='auto'} onChange={e=>setSeconds(e.target.value)}/><button disabled={!confirmed||video.source==='auto'||!/^\d{1,5}$/.test(seconds)||Number(seconds)>=86400} onClick={()=>align(Date.now()+delta.current-Number(seconds)*1000)}>Sync</button><button disabled={!confirmed||video.source==='auto'} onClick={()=>align(null)}>Game only</button></div>
    <p>Use the uncut video. Try looking 5 seconds before the tap.</p></details>
    <details><summary>Event log · {marks.length} taps</summary>
    <p>{kinds.map(k=>k+' '+marks.filter(m=>m.kind===k).length).join(' · ')}</p>
    {[...new Set(marks.map(m=>m.player).filter(Boolean))].map(name=><p key={name}><b>{name}</b> · {kinds.map(k=>[k,marks.filter(m=>m.player===name&&m.kind===k).length] as const).filter(([,n])=>n).map(([k,n])=>k+' '+n).join(' · ')}</p>)}
    <button disabled={!marks.length} onClick={()=>download()}>Export CSV</button>
    <button disabled={!games.length} onClick={()=>download(true)}>Export starting positions</button>
    {marks.map(m=><p key={m.marker}><b>G{gameNo(m.sgid)} · {m.player?m.player+' · ':''}{m.kind}</b> · {new Date(m.tapped).toLocaleTimeString()}<br/><small>Game {elapsed(m)} {m.video!==null?' · Video '+clock(m.video):''}</small> {m.mine&&<button onClick={()=>{if(confirm('Remove this tap?'))undo(m)}}>Remove</button>}</p>)}
    </details>
  </section></div>
}

type Auth={access_token:string,refresh_token:string,until:number}
function Spotify({id,user}:{id:string,user:string}){
  const key='court.spotify.'+user, redirect=location.origin+'/api/games/spotify/callback'
  const client='b6a3368e94eb4dd7976522faab1c0aa2'
  const [ready,setReady]=useState(()=>!!sessionStorage.getItem(key))
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  async function login(){
    try{
      const verifier=crypto.randomUUID().split('-').join('')+crypto.randomUUID().split('-').join('')
      const challenge=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
      const state=id+'.'+crypto.randomUUID().split('-').join('')
      sessionStorage.setItem(key+'.pending',JSON.stringify({state,verifier}))
      location.assign('https://accounts.spotify.com/authorize?'+new URLSearchParams({
        response_type:'code',client_id:client,redirect_uri:redirect,state,
        scope:'user-read-playback-state user-modify-playback-state',code_challenge_method:'S256',
        code_challenge:btoa(String.fromCharCode(...new Uint8Array(challenge))).split('+').join('-').split('/').join('_').split('=').join('')
      }))
    }catch{setMessage('Use HTTPS with browser storage enabled.')}
  }
  function disconnect(){
    sessionStorage.removeItem(key);sessionStorage.removeItem(key+'.pending');setReady(false);setMessage('')
  }
  async function token(params:Record<string,string>):Promise<Auth>{
    const res=await fetch('https://accounts.spotify.com/api/token',{method:'POST',body:new URLSearchParams({...params,client_id:client})})
    if(!res.ok){disconnect();throw Error('Check the Spotify client ID and redirect URI, then connect again.')}
    const data=await res.json()
    const auth={access_token:data.access_token,refresh_token:data.refresh_token||params.refresh_token,until:Date.now()+data.expires_in*1000}
    sessionStorage.setItem(key,JSON.stringify(auth));setReady(true);return auth
  }
  useEffect(()=>{
    const q=new URLSearchParams(location.hash.slice(1))
    if(!q.has('state'))return
    history.replaceState(history.state,'',location.pathname+location.search)
    const pending=JSON.parse(sessionStorage.getItem(key+'.pending')||'null')
    sessionStorage.removeItem(key+'.pending')
    const code=q.get('code')
    if(!code||!pending||q.get('state')!==pending.state){setMessage('Spotify connection canceled. Try again.');return}
    setBusy(true)
    token({code,code_verifier:pending.verifier,grant_type:'authorization_code',redirect_uri:redirect})
      .catch(e=>setMessage(e.message)).finally(()=>setBusy(false))
  },[])
  async function control(cmd:string){
    if(busy)return
    setBusy(true);setMessage('')
    try{
      let auth:Auth=JSON.parse(sessionStorage.getItem(key)||'null')
      if(!auth){disconnect();return}
      if(Date.now()+30000>=auth.until)auth=await token({grant_type:'refresh_token',refresh_token:auth.refresh_token})
      async function send(path:string,method:string){
        const r=await fetch('https://api.spotify.com/v1/me/player'+path,{method,headers:{Authorization:'Bearer '+auth.access_token}})
        if(r.status===401){disconnect();throw Error('Reconnect Spotify.')}
        if(r.status===403)throw Error('Check Premium and device permissions.')
        if(r.status===429)throw Error('Spotify is busy. Wait before retrying.')
        if(r.status===404||method==='GET'&&r.status===204)throw Error('Start playback in Spotify first.')
        if(!r.ok)throw Error('Spotify could not complete that command.')
        return r
      }
      if(cmd==='+'||cmd==='-'){
        const {device}=await (await send('','GET')).json()
        if(!device?.supports_volume||typeof device.volume_percent!=='number')throw Error('Use the volume buttons on this device.')
        cmd='volume?volume_percent='+Math.min(100,Math.max(0,device.volume_percent+(cmd==='+'?10:-10)))
      }
      await send('/'+cmd,['previous','next'].includes(cmd)?'POST':'PUT')
      setMessage('Command sent')
    }catch(e){setMessage(e instanceof Error?e.message:'Check your connection.')}
    finally{setBusy(false)}
  }
  return <div>
    <div className="row"><b style={{color:'#65ec96'}}>Spotify</b>
    {ready?<button disabled={busy} onClick={disconnect}>Disconnect</button>:<button disabled={busy} onClick={login}>{busy?'Connecting…':'Connect Spotify'}</button>}</div>
    {ready?<div className="music">{[['previous','Prev'],['play','Play'],['pause','Pause'],['next','Next'],['-','Vol−'],['+','Vol+']].map(([c,label])=><button key={c} disabled={busy} onClick={()=>control(c)}>{label}</button>)}</div>
    :<small>Start Spotify Premium on this phone or speaker, then connect to control playback.</small>}
    {message&&<p role="status">{message}</p>}
  </div>
}

type TestRoom={epoch:number,rev:number,roster:string[],games:SubGame[],count:number}
const endpoint='/api/admin/practice'
const phone='/practice?remote=1'
export function TestCourt(){
  const {username,isAdmin,apiFetch}=useAuth()
  const navigate=useNavigate()
  const remote=new URLSearchParams(useLocation().search).get('remote')==='1'
  const [room,setRoom]=useState<TestRoom>()
  const [names,setNames]=useState('Cliff, Dan, Tom, Barry, Chad, Scott')
  const [dialog,setDialog]=useState<number>()
  const [problem,setProblem]=useState('')
  const [offline,setOffline]=useState(false)
  const [busy,setBusy]=useState(false)
  const [copied,setCopied]=useState(false)
  const {data}=useApi<{games:PastGame[]}>(isAdmin&&!remote?'/api/games/analytics?lineupFor=practice':'')
  const accept=(r:TestRoom)=>setRoom(old=>!old||r.rev>old.rev||r.rev===old.rev&&r.count>old.count?r:old)
  useEffect(()=>{
    if(!isAdmin)return
    let stopped=false
    async function poll(){
      try{
        const r=await apiFetch<TestRoom>(endpoint)
        if(!stopped){accept(r);setOffline(false)}
      }catch{if(!stopped)setOffline(true)}
    }
    void poll()
    const timer=setInterval(poll,2500)
    return ()=>{stopped=true;clearInterval(timer)}
  },[isAdmin,apiFetch])
  if(!isAdmin)return <p>Sign in as an admin to run test games.</p>
  if(!room)return <p role="status">{offline?'Cannot load test games. Retrying…':'Opening test games…'}</p>
  const {epoch,rev,games}=room
  const id='test-'+epoch
  const roster=room.roster.length?room.roster:names.split(',').map(n=>n.trim()).filter(Boolean)
  const players=roster.map(username=>({username}))
  const active=games.find(g=>g.status==='in_progress')
  const close=()=>setDialog(undefined)
  async function send(action:string,fields:object={}){
    const body=JSON.stringify({...fields,action,epoch,rev})
    const r=await apiFetch<TestRoom>(endpoint,{method:'POST',body})
    accept(r)
    return r
  }
  // Reuse the live controls, but only allow operations on the private test endpoint.
  async function request<T>(path:string,opts:RequestInit={}):Promise<T>{
    const base='/api/games/'+id
    const post=opts.method==='POST'
    const body=JSON.parse(String(opts.body||'{}'))
    if(path===base+'/markers')return post?await send('mark',{mark:body}) as T:apiFetch<T>(endpoint+'/markers')
    if(path===base+'/scream'&&active)return post?await send('scream',{sgid:active.sgid}) as T:apiFetch<T>(endpoint)
    if(opts.method==='PUT'&&active&&path===base+'/subgame/'+active.sgid+'/opening'){
      const r=await send('opening',{sgid:active.sgid,opening:body})
      return r.games.find(g=>g.sgid===active.sgid)!.opening as T
    }
    if(post&&path===base+'/startgame')return await send('start',{...body,roster}) as T
    if(post&&active&&path==='/api/games/subgame/'+active.sgid+'/uncounted')return await send('end',{...body,sgid:active.sgid}) as T
    throw Error('Unavailable in test mode.')
  }
  if(remote)return <CourtRemote key={id} id={id} user={username!} games={games} request={request} exit={()=>navigate('/practice',{replace:true})}/>
  async function run(action:string,fields?:object){
    setProblem('');setBusy(true)
    try{await send(action,fields);close()}
    catch(e){setProblem(e instanceof Error?e.message:'Please try again.')}
    finally{setBusy(false)}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(location.origin+phone);setCopied(true)}
    catch{prompt('Copy the test remote link',location.origin+phone)}
  }
  const valid=roster.length>=2&&roster.length<=12&&new Set(roster.map(n=>n.toLowerCase())).size===roster.length&&roster.every(n=>n.length<=30)
  const next=valid&&!active&&roster.length>=4?project(roster,games,data?.games??[],-1,1)[0]:null
  return <div className="practice" style={{maxWidth:640,margin:'auto',overflowWrap:'anywhere'}}>
    <style>{'.practice .modal-backdrop{z-index:1100}.practice .modal{max-height:92dvh;overflow:auto}.practice .modal-title:before{content:"TEST";color:#573400;background:#ffda90;padding:4px 7px;margin-right:8px;font:700 13px system-ui;vertical-align:middle}.practice .card{padding:18px;margin-bottom:14px}.practice .tools{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}.practice .btn{min-height:44px}'}</style>
    {active?<>
      <Link to={phone} className="btn" style={{position:'fixed',top:12,left:10,zIndex:1001,background:'#ffcb65',color:'#231900'}}>TEST · Remote</Link>
      <LiveGameTimer key={active.sgid} players={players} games={games} subGame={active} eventId={id} apiFetch={request} isAdmin onEndGame={()=>setDialog(active.sgid)}/>
      {dialog===active.sgid&&<ScoreEntryModal test subGame={active} apiFetch={request} onClose={close} onEnded={close}/>}
    </>:<>
      <h1 className="page-title">Test games</h1>
      <div className="card" style={{borderTop:'5px solid #ffcb65'}}>
        <strong>Practice only · Admin</strong>
        <p>Try the timer, rotation and scores without affecting real events, BAR, stats, texts or recaps.</p>
        {!games.length&&<details style={{marginTop:12}}><summary style={{cursor:'pointer'}}>Change sample players</summary>
          <label>2–12 names, separated by commas
            <input className="settings-input" value={names} onChange={e=>setNames(e.target.value)}/>
          </label>
        </details>}
        {!valid&&<p role="alert">Use 2–12 different names up to 30 characters each.</p>}
        {next&&<div style={{marginTop:16,padding:14,background:'var(--green-light)'}}>
          <strong>Game {games.length+1} · {next.team1.join(' & ')} vs. {next.team2.join(' & ')}</strong>
          <p>Resting · {next.rest.join(', ')||'Nobody'}</p>
        </div>}
        <div className="tools">
          {next&&<button className="btn btn-primary" disabled={busy} onClick={()=>run('start',{roster,team1:next.team1,team2:next.team2,durationMinutes:15})}>Start test game</button>}
          <button className="btn btn-secondary" disabled={busy||!valid} onClick={()=>setDialog(rev)}>Pick teams & timer</button>
        </div>
        {problem&&<p role="alert">{problem}</p>}
        {dialog===rev&&<TeamPickerModal players={players} eventId={id} apiFetch={request} onClose={close} onStarted={close}/>}
      </div>
      <div className="card">
        <strong>Net-post phone</strong>
        <p>Sign in as {username} on both devices. Open the test remote on your phone and start a game on the iPad.</p>
        <div className="tools"><Link className="btn btn-secondary" to={phone}>Open test remote</Link>
          <button className="btn btn-secondary" onClick={copy}>{copied?'Link copied':'Copy phone link'}</button></div>
      </div>
      {!!games.length&&<div className="card">
        <strong>Test results</strong>
        {games.map((g,i)=><p key={g.sgid}>{i+1}. {g.team1.join(' & ')} vs. {g.team2.join(' & ')} · <b>{g.team1score==null?'No score':g.team1score+'–'+g.team2score}</b> · {clock(Date.parse(g.endedat!)-Date.parse(g.startedat!))}</p>)}
        <div className="tools"><button className="btn btn-danger" disabled={busy} onClick={()=>{if(confirm('Clear all test games and remote taps on your devices? Export any taps you want to keep first.'))void run('reset')}}>Reset test games</button></div>
      </div>}
      <Link className="btn btn-secondary" to="/gameday">Back to Gameday</Link>
    </>}
    {offline&&<p role="alert" style={{position:'fixed',bottom:0,zIndex:1002,background:'#ffda90'}}>Connection lost. Retrying…</p>}
  </div>
}
