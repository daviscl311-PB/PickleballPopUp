import {useEffect,useRef,useState} from 'react';

type Game={sgid:number|string,status?:string,startedat?:string|null,team1:string[],team2:string[]}
type Mark={player?:string|null,marker:string,sgid:number,kind:string,tapped:number,video:number|null,mine:boolean,removed?:boolean}
type Props={id:string,user:string,games:Game[],request:<T>(path:string,opts?:RequestInit)=>Promise<T>,exit:()=>void}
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
#court{position:fixed;inset:0;z-index:2000;overflow:auto;overscroll-behavior:contain;background:#0c1b1d;color:white;font:16px/1.3 system-ui;font-variant-numeric:tabular-nums}
#court section{max-width:650px;margin:auto;padding:max(10px,env(safe-area-inset-top)) 12px max(20px,env(safe-area-inset-bottom));display:grid;gap:10px}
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
@media(orientation:landscape) and (max-height:550px){#court .pad{grid-template-columns:repeat(3,1fr)}#court .pad button{min-height:66px}#court section{gap:5px}}
`
export default function CourtRemote({id,user,games,request,exit}:Props){
  const key='court.v1.'+id+'.'+user, url='/api/games/'+id+'/markers'
  const [now,setNow]=useState(Date.now), delta=useRef(0)
  const [sync,setSync]=useState('Connecting…')
  const [saved,setSaved]=useState<Mark[]>([])
  const [pending,setPending]=useState<Mark[]>(()=>stored(key,[]))
  const queue=useRef(pending),busy=useRef(false)
  const [warning,warn]=useState('')
  const [origin,setOrigin]=useState<number|null>(()=>stored(key+'.video',null))
  const [seconds,setSeconds]=useState('0')
  const active=games.find(g=>g.status==='in_progress')
  const [pick,setPick]=useState<{game:string,player:string|null}|null>(null)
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
    if(!active||!selected)return
    if(origin!==null&&Date.now()-origin>86400000)align(null)
    const time=Date.now()
    const m={player:selected.player,marker:crypto.randomUUID(),kind,sgid:Number(active.sgid),tapped:Math.round(time+delta.current),mine:true,video:origin===null||time-origin>86400000?null:Math.max(0,time-origin),removed:false}
    setPick(null)
    persist([...queue.current,m]);navigator.vibrate?.(35);void refresh()
  }
  function undo(m:Mark){
    persist([...queue.current.filter(x=>x.marker!==m.marker),{...m,removed:true}]);void refresh()
  }
  function align(value:number|null){
    setOrigin(value)
    try{localStorage.setItem(key+'.video',JSON.stringify(value))}catch{warn('Video sync will reset on reload.')}
  }
  function download(){
    const csvName=(s:string)=>'"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"'
    const csv=['Game,Game ID,Player,Event,UTC,Game elapsed,Video elapsed,Video milliseconds,Sync',...marks.slice().reverse().map(m=>[gameNo(m.sgid),m.sgid,csvName(m.player??""),m.kind,new Date(m.tapped).toISOString(),elapsed(m),m.video===null?'':clock(m.video),m.video??'',pending.some(p=>p.marker===m.marker)?'Pending':'Saved'].join(','))].join('\r\n')
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='Court-'+id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  const last=current[0]
  return <div id="court"><style>{style}</style><section>
    <div className="row"><button onClick={exit}>‹ Event</button><b>Court Remote</b><strong>{active?.startedat?clock(now+delta.current-Date.parse(active.startedat)):'—'}</strong></div>
    <div className="row"><small>{active?'Game '+gameNo(Number(active.sgid)):'Waiting for a game to start'}</small>
    <small>{sync}{pending.length?' · '+pending.length+' pending':''}</small></div>
    {warning&&<b role="alert">{warning}</b>}
    {active&&<>
      <div className="teams">{[active.team1,active.team2].map((team,i)=><div key={i}>
        <small>TEAM {i?'B':'A'}</small>
        {team.map(name=><button key={name} aria-pressed={selected?.player===name} onClick={()=>choose(name)}>{name}</button>)}
      </div>)}</div>
      <div className="row"><b aria-live="polite">{selected?'2 · '+(selected.player??'Whole game')+' — tap action':'1 · Tap a player'}</b>
        <button aria-pressed={selected?.player===null} onClick={()=>choose(null)}>Whole game</button></div>
    </>}
    <div className="pad">{kinds.map((k,n)=><button key={k} disabled={!active||!selected} style={{background:colors[n]}} onClick={()=>add(k)}>{k}<b>{current.filter(m=>m.kind===k).length}</b></button>)}</div>
    <div className="row"><span aria-live="polite">{last?(last.player?last.player+' · ':'')+last.kind+' · '+(last.video===null?'Game '+elapsed(last):'Video '+clock(last.video)):'No taps yet'}</span><button disabled={!last?.mine} onClick={()=>undo(last)}>Undo</button></div>
    <Spotify id={id} user={user}/>
    <details><summary>{origin===null?'Sync video clock':'Video '+clock(now-origin)+' · Adjust'}</summary>
    <p>Enter the elapsed seconds on your camera and tap Sync. Use 0 when you start recording. This clock runs across games and applies to future taps only.</p>
    <div className="row"><input aria-label="Video seconds" style={{width:92}} inputMode="numeric" value={seconds} onChange={e=>setSeconds(e.target.value)}/><button disabled={!/^\d{1,5}$/.test(seconds)||Number(seconds)>=86400} onClick={()=>align(Date.now()-Number(seconds)*1000)}>Sync</button><button onClick={()=>align(null)}>Game only</button></div>
    <p>Use the uncut video. Try looking 5 seconds before the tap.</p></details>
    <details><summary>Event log · {marks.length} taps</summary>
    <p>{kinds.map(k=>k+' '+marks.filter(m=>m.kind===k).length).join(' · ')}</p>
    {[...new Set(marks.map(m=>m.player).filter(Boolean))].map(name=><p key={name}><b>{name}</b> · {kinds.map(k=>[k,marks.filter(m=>m.player===name&&m.kind===k).length] as const).filter(([,n])=>n).map(([k,n])=>k+' '+n).join(' · ')}</p>)}
    <button disabled={!marks.length} onClick={download}>Export CSV</button>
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
