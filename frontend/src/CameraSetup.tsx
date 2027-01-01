import {useState} from 'react';
import {Bluetooth, Copy, Plus, Smartphone} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {useAuth} from './context/AuthContext';

type Camera={
  device:string; name:string; state:string; online:boolean; primary:boolean;
  transport?:'phone'|'dji'; label?:string; detail?:string; removable?:boolean;
};
type Props={
  eventId:string; status:{paired:boolean;cameras?:Camera[]}|null;
  canManage:boolean; completed?:boolean;
};
const angles=['Baseline','Sideline','Far end','Near end','Left side','Right side'];
const row={display:'flex',gap:8,flexWrap:'wrap' as const,alignItems:'center'};
const stack={display:'grid',gap:10,minWidth:0};
const stateLabels:Record<string,string>={ready:'Ready',recording:'● Recording',saving:'Saving',error:'Needs help',waiting:'Waiting'};
const stateText=(c:Camera)=>c.online?(stateLabels[c.state]||'Offline'):'Offline';
const sameName=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();
const cameraSite='https://barn-court-cam.feynylon16.chatgpt.site';

// Both the event and BARn Vision use this same flow. The private phone link
// lives only in this instance and the QR is rendered locally in the browser.
export function CameraSetup({eventId,status,canManage,completed}:Props){
  const {apiFetch}=useAuth();
  const [adding,setAdding]=useState(false);
  const [angle,setAngle]=useState('');
  const [link,setLink]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState<Camera>();
  const [copied,setCopied]=useState(false);
  const cameras=status?.paired?status.cameras||[]:[];
  const online=cameras.filter(c=>c.online&&c.state!=='offline');
  const active=online.some(c=>c.state==='recording'||c.state==='saving');
  const hasName=(name:string)=>cameras.some(c=>sameName(c.name,name));
  const full=cameras.length>=6;
  const editable=canManage&&!!eventId&&!completed;
  const invalid=!angle.trim()||hasName(angle);
  const base='/api/games/'+encodeURIComponent(eventId)+'/vision/';
  const joined=link&&online.find(c=>c.transport!=='dji'&&sameName(c.name,angle));
  function toggleAdd(on:boolean){
    setAngle(angles.find(a=>!hasName(a))||'');
    setLink('');setError('');setCopied(false);setAdding(on);setRetry(undefined);
  }
  function bluetooth(add:boolean,device?:string){
    const detail=add?{event:Number(eventId),add:true,angle:angle.trim()}:{event:Number(eventId),device};
    window.dispatchEvent(new CustomEvent('barn-dji-setup',{detail}));
    toggleAdd(false);
  }
  async function request(action:'invite'|'pair'|'forget',camera?:Camera){
    if(!editable||busy)return;
    if(action==='pair'&&!window.confirm('Reset the links for every phone? All phones will need a new code. Saved videos stay safe.'))return;
    if(action==='forget'&&(!camera?.removable||!window.confirm('Remove '+camera.name+' from this list? Saved videos stay safe.')))return;
    setBusy(true);setCopied(false);setError('');
    try{
      const data=await apiFetch<{token?:string}>(base+action,{method:'POST',body:JSON.stringify(action==='forget'&&camera?{device:camera.device}:{})});
      if(action==='invite'){
        if(!data.token)throw Error('No camera link received. Try again.');
        const hash=new URLSearchParams({pair:data.token,angle:camera?.name||angle.trim()});
        setLink(cameraSite+'/?role=live&event='+encodeURIComponent(eventId)+'#'+hash.toString());
      }else toggleAdd(false);
    }catch(e){setError(e instanceof Error?e.message:'Could not update cameras. Try again.')}
    finally{setBusy(false)}
  }
  return <section className="card bv-card" style={{...stack,padding:15}}>
    <div style={{...row,justifyContent:'space-between'}}>
      <strong style={{fontSize:19}}>Cameras</strong>
      <span role="status">{status?online.length+' online · '+cameras.length+'/6 paired':'Checking cameras…'}</span>
    </div>
    {cameras.map(c=><div key={c.device} style={{...stack,borderTop:'1px solid var(--border, #cdd6c9)',paddingTop:10}}>
      <div style={{...row,justifyContent:'space-between'}}>
        <b style={{overflowWrap:'anywhere'}}>{c.name} · {c.transport==='dji'?'DJI':'Phone'}</b>
        <strong style={{color:c.online&&['ready','recording'].includes(c.state)?'var(--green, #1a6b39)':'inherit'}}>{stateText(c)}</strong>
      </div>
      <small>{c.primary?'Main clock · ':''}{c.online?[c.label,c.detail].filter(Boolean).join(' · '):c.transport==='dji'?'Open DJI controls and reconnect.':'Open the camera page on this phone. Keep it awake.'}</small>
      {editable&&(!c.online||c.state==='error')&&<div style={row}>
        {c.transport==='dji'?<button type="button" className="btn btn-secondary" onClick={()=>bluetooth(false,c.device)}>Reconnect DJI</button>:
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setAngle(c.name);setRetry(c);setAdding(true);setLink('');void request('invite',c)}}>New code for this phone</button>}
        {c.removable&&<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void request('forget',c)}>Remove offline camera</button>}
      </div>}
    </div>)}
    {editable&&<>
      {!adding&&<div style={row}>
        <button type="button" className="btn btn-primary" disabled={busy||full} onClick={()=>toggleAdd(true)}>
          <Plus size={20}/>{cameras.length?'Add another camera':'Add camera'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={()=>bluetooth(false)}>DJI controls</button>
      </div>}
      {full&&<small>All six spots are in use. Remove an offline camera to free a spot.</small>}
      {adding&&retry&&!link&&<button className="btn btn-primary" type="button" disabled={busy} onClick={()=>void request('invite',retry)}>{busy?'Making code…':'Try again'}</button>}
      {adding&&!link&&!retry&&<div style={stack}>
        <label style={stack}><b>Where is this camera?</b>
          <input value={angle} maxLength={40} disabled={busy} onChange={e=>setAngle(e.target.value)} placeholder="Name this angle" style={{fontSize:17,padding:10,width:'100%',boxSizing:'border-box'}}/>
        </label>
        <div style={row}>{angles.slice(0,4).map(a=><button type="button" key={a} disabled={busy||hasName(a)} className={'btn '+(angle===a?'btn-primary':'btn-secondary')} onClick={()=>setAngle(a)}>{a}</button>)}</div>
        {invalid&&<small>Give each camera a different name.</small>}
        <div style={row}>
          <button type="button" className="btn btn-primary" disabled={busy||invalid||full} onClick={()=>void request('invite')}><Smartphone size={20}/>{busy?'Please wait…':'Phone · Show QR'}</button>
          <button type="button" className="btn btn-primary" disabled={busy||invalid||full} onClick={()=>bluetooth(true)}><Bluetooth size={20}/>Bluetooth · DJI</button>
        </div>
        <small>For DJI Action 5 Pro, use Chrome on an Android tablet. Try up to two DJI cameras on this tablet.</small>
      </div>}
      {link&&<div style={stack}>
        <b>{angle.trim()} · {joined?stateText(joined):'Scan with this phone'}</b>
        <QRCodeSVG value={link} size={224} marginSize={4} level="M" title={'Pair '+angle.trim()} style={{maxWidth:'100%',height:'auto',justifySelf:'center'}}/>
        <span>Tap Enable camera. Aim at the court. Keep the page open.</span>
        <div style={row}>
          <button type="button" className="btn btn-secondary" onClick={async()=>{
            try{await navigator.clipboard.writeText(link);setCopied(true);setError('')}
            catch{setError('Press and hold Open camera to copy the link.')}
          }}><Copy size={18}/>{copied?'Copied':'Copy link'}</button>
          <a className="btn btn-secondary" href={link} target="_blank" rel="noopener noreferrer">Open camera</a>
        </div>
        <small>Keep this code private. It works until this event’s pairing expires or is reset.</small>
      </div>}
      {adding&&<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>toggleAdd(false)}>{link?'Done':'Cancel'}</button>}
      <span>Check for <b>Ready</b>. Confirm positions to start recording. End the game to stop. DJI clips stay on each camera.</span>
      {status?.paired&&!adding&&<details>
        <summary>Phone link settings</summary>
        <p>Reset only if a private link was shared by mistake. Each phone will need a new link.</p>
        <button type="button" className="btn btn-secondary" disabled={busy||active} onClick={()=>void request('pair')}>Reset phone links</button>
      </details>}
      {error&&<p role="alert">{error}</p>}
    </>}
    {!editable&&<small>{completed?'This session has ended.':'The host or an admin can add cameras.'}</small>}
  </section>;
}
