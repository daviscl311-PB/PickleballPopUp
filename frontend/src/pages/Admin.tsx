import {highlightURL,maxClips} from '../../../backend/src/recapHighlights.mjs';
import { Breakdown, RecapClips, type Recap } from './Results';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { useApi, useNotification } from '../hooks/useApi';
import type { Game } from '../types';
import AdminWeek from './AdminWeek';
import AdminPlayers from './AdminPlayers';
import {VisionAdmin} from '../CourtSetup';

interface AdminPlayer { uid: number; username: string; smsoptin: boolean; phonelast4: string | null; status: string | null }
interface OutboxRow { id: number; username: string | null; kind: string; direction: string; body: string; status: string; error: string | null; createdat: string }

const STATUS_LABEL: Record<string, string> = {
  queued: 'queued', invited: 'asked', joined: 'said yes', declined: 'said no', selected: 'selected', not_selected: 'not selected',
};

// Next Sunday 10:00 local, formatted for <input type="datetime-local">.
function nextSunday10(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  d.setHours(10, 0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function EventTexts() {
  const { apiFetch, isAdmin } = useAuth();
  const { show, Notification } = useNotification();
  const { data: games } = useApi<Game[]>('/api/games');
  const events = useMemo(
    () => (games ?? []).filter(g => (g.status ?? g.Status) === 'scheduled' && new Date(g.gametime ?? g.GameTime ?? 0).getTime() > Date.now() - 24 * 3600e3)
      .sort((a, b) => new Date(a.gametime ?? a.GameTime ?? 0).getTime() - new Date(b.gametime ?? b.GameTime ?? 0).getTime()),
    [games]
  );
  const [gid, setGid] = useState<number | null>(null);
  const [players, setPlayers] = useState<AdminPlayer[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [note, setNote] = useState('');
  const [sendAt, setSendAt] = useState(nextSunday10());
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (gid === null && events.length) setGid((events[0].gid ?? events[0].GID) as number); }, [events, gid]);

  const load = async () => {
    if (gid === null) return;
    try {
      const [p, o] = await Promise.all([
        apiFetch<AdminPlayer[]>(`/api/admin/games/${gid}/players`),
        apiFetch<OutboxRow[]>('/api/admin/outbox'),
      ]);
      setPlayers(p); setOutbox(o);
    } catch (e) { show(e instanceof Error ? e.message : 'Load failed', 'error'); }
  };
  useEffect(() => { setChecked(new Set()); load(); }, [gid]);

  if (!isAdmin) return <div className="empty-state"><div className="empty-title">Admins only</div></div>;

  const toggle = (uid: number) => setChecked(prev => { const n = new Set(prev); n.has(uid) ? n.delete(uid) : n.add(uid); return n; });
  const post = async (path: string, body: object, ok: (r: any) => string) => {
    setBusy(true);
    try { const r = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }); show(ok(r), 'success'); await load(); }
    catch (e) { show(e instanceof Error ? e.message : 'Failed', 'error'); }
    finally { setBusy(false); }
  };
  const base = `/api/admin/games/${gid}`;
  const uids = [...checked];
  const noPicks = uids.length === 0;
  const warnNoOptIn = players.filter(p => checked.has(p.uid) && !p.smsoptin).length;

  const btn = (label: string, onClick: () => void, disabled: boolean, primary = false) => (
    <button
      className={`btn btn-block ${primary ? 'btn-primary' : 'btn-secondary'}`}
      style={{ minHeight: 44, justifyContent: 'center' }}
      disabled={disabled || busy}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const step = (n: number, title: string, hint: string | null, body: ReactNode) => (
    <section className="card" style={{ padding: 16, marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: hint ? 4 : 12 }}>
        <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 99, background: 'var(--green)', color: 'var(--white)', fontWeight: 800, fontSize: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
        <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>{title}</h2>
      </div>
      {hint && <p style={{ fontSize: 13, color: 'var(--gray-500)', margin: '0 0 12px 38px' }}>{hint}</p>}
      {body}
    </section>
  );

  const fieldLabel = { display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--gray-700)', marginBottom: 6 } as const;

  return (
    <div>

      <div className="card" style={{ padding: 16, marginTop: 16 }}>
        <label htmlFor="admin-event" style={fieldLabel}>Event</label>
        <select id="admin-event" className="settings-input" value={gid ?? ''} onChange={e => setGid(Number(e.target.value))} style={{ minHeight: 44 }}>
          {events.length === 0 && <option value="">No upcoming events</option>}
          {events.map(g => {
            const id = (g.gid ?? g.GID) as number;
            return <option key={id} value={id}>{new Date(g.gametime ?? g.GameTime ?? '').toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} - {g.location ?? g.Location}</option>;
          })}
        </select>
      </div>

      {gid !== null && (
        <>
          {step(1, `Pick players (${checked.size} picked)`, 'Everyone you tick gets the next text you send.', (
            <>
              {players.map(p => (
                <label key={p.uid} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, padding: '4px 0', borderBottom: '1px solid var(--gray-100)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={checked.has(p.uid)} onChange={() => toggle(p.uid)} style={{ width: 20, height: 20, accentColor: 'var(--green)', flexShrink: 0 }} />
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.username}</span>
                  <span style={{ fontSize: 12, color: p.smsoptin ? 'var(--green)' : 'var(--danger)', whiteSpace: 'nowrap' }}>
                    {p.smsoptin ? `text ...${p.phonelast4}` : 'no texts'}
                  </span>
                  <span className="badge badge-gray" style={{ whiteSpace: 'nowrap' }}>{p.status ? STATUS_LABEL[p.status] ?? p.status : 'not asked'}</span>
                </label>
              ))}
              {warnNoOptIn > 0 && <div role="status" style={{ fontSize: 13, color: 'var(--danger)', marginTop: 10 }}>{warnNoOptIn} picked player(s) have not opted in to texts and will be skipped.</div>}
            </>
          ))}

          {step(2, 'Ask who can play', 'Players reply YES or NO by text.', (
            <>
              <label htmlFor="admin-note" style={fieldLabel}>Extra comment added to every text (optional)</label>
              <textarea id="admin-note" className="settings-input" value={note} onChange={e => setNote(e.target.value)} maxLength={300} rows={2} placeholder="e.g. Bring water, court 3" />
              <div style={{ marginTop: 12 }}>{btn('Ask availability now', () => post(`${base}/invite`, { uids, note }, r => `Sent ${r.sentNow}`), noPicks, true)}</div>
              <label htmlFor="admin-sendat" style={{ ...fieldLabel, marginTop: 16 }}>Or send it later</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input id="admin-sendat" className="settings-input" type="datetime-local" value={sendAt} onChange={e => setSendAt(e.target.value)} style={{ flex: '1 1 200px', minHeight: 44, width: 'auto' }} />
                <div style={{ flex: '0 0 auto' }}>{btn('Queue it', () => post(`${base}/invite`, { uids, note, sendAt: new Date(sendAt).toISOString() }, r => `Queued ${r.queued}`), noPicks || !sendAt)}</div>
              </div>
            </>
          ))}

          {step(3, 'Confirm the roster', 'Ticked players are playing and get an "in" text. Players who said yes but were not ticked get no text; they just stop seeing the event.', (
            btn('Confirm roster', () => post(`${base}/select`, { selected: uids, note }, r => `${r.picked} selected and texted, ${r.dropped} left out (no text)`), noPicks, true)
          ))}

          {step(4, 'Send the schedule', 'Texts everyone selected the time, place and who is playing. Day-before reminders go out on their own.', (
            btn('Send schedule with names', () => post(`${base}/schedule`, { note }, r => `Schedule sent to ${r.sent}`), false, true)
          ))}
        </>
      )}

      <section className="card" style={{ padding: 16, marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>Text log</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            {btn('Send due texts now', () => post('/api/admin/run-scheduler', {}, r => `${r.invites} invites, ${r.reminders} reminders`), false)}
            {btn('Refresh', load, false)}
          </div>
        </div>
        {outbox.length === 0 && <div style={{ fontSize: 13, color: 'var(--gray-500)' }}>No texts yet.</div>}
        {outbox.map(m => (
          <div key={m.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 13 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{m.direction === 'in' ? 'from' : 'to'} {m.username}</strong>
              <span className="badge badge-gray">{m.kind}</span>
              <span className={`badge ${m.status === 'failed' ? 'badge-red' : m.status === 'skipped' ? 'badge-yellow' : 'badge-green'}`}>{m.status}</span>
              <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--gray-500)' }}>{new Date(m.createdat).toLocaleTimeString()}</span>
            </div>
            <div style={{ color: 'var(--gray-700)', whiteSpace: 'pre-wrap', marginTop: 4 }}>{m.body}</div>
            {m.error && <div style={{ color: 'var(--danger)' }}>{m.error}</div>}
          </div>
        ))}
      </section>

      <details className="card" style={{ padding: 16, marginTop: 16 }}>
        <summary style={{ fontWeight: 700, cursor: 'pointer', minHeight: 24 }}>Testing tools: pretend a player texted back</summary>
        <p style={{ fontSize: 13, color: 'var(--gray-500)', margin: '8px 0 12px' }}>Tick exactly one player in step 1. Works without a text provider.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['YES', 'NO', 'STOP'].map(t => (
            <div key={t} style={{ flex: '1 1 90px' }}>
              {btn(`Reply ${t}`, () => {
                if (checked.size !== 1) { show('Tick exactly one player', 'error'); return; }
                post('/api/admin/simulate-reply', { uid: uids[0], text: t }, () => `Simulated ${t}`);
              }, false)}
            </div>
          ))}
        </div>
      </details>
      {Notification}
    </div>
  );
}

export default function Admin() {
  const { isAdmin, apiFetch } = useAuth();
  const [tab, setTab] = useState<'week' | 'event' | 'players' | 'recap' | 'vision'>(window.location.hash==='#vision'?'vision':window.location.hash==='#recap'?'recap':'week');
  // Texts that failed in the last 24 hours. The usual cause is an empty Twilio balance, and nothing else tells the admin.
  const [failed, setFailed] = useState<{ n: number; latest: string } | null>(null);
  useEffect(() => {
    if (!isAdmin) return;
    apiFetch<OutboxRow[]>('/api/admin/outbox').then(rows => {
      const recent = rows.filter(r => r.direction === 'out' && r.status === 'failed' && Date.now() - new Date(r.createdat).getTime() < 864e5);
      setFailed(recent.length ? { n: recent.length, latest: recent[0].error ?? '' } : null);
    }).catch(() => {});
  }, [isAdmin, apiFetch, tab]);
  if (!isAdmin) return <div className="empty-state"><div className="empty-title">Admins only</div></div>;
  const tabBtn = (id: typeof tab, label: string) => (
    <button role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`btn btn-block ${tab === id ? 'btn-primary' : 'btn-secondary'}`} style={{ minHeight: 44, justifyContent: 'center' }}>{label}</button>
  );
  return (
    <div className="fade-in">
      <div className="page-title">Admin</div>
      <div className="page-subtitle">Schedule, texts, players and court tools</div>
      {failed && (
        <div role="alert" style={{ marginTop: 16, padding: 14, background: 'var(--danger-light)', color: 'var(--danger)', borderRadius: 'var(--radius-md)', fontSize: 14 }}>
          <strong>{failed.n} {failed.n === 1 ? 'text' : 'texts'} failed in the last 24 hours.</strong> Players may not have received {failed.n === 1 ? 'it' : 'them'}.
          This usually means the Twilio balance has run out. Check Billing at console.twilio.com and add funds.{failed.latest && <> Latest error: {failed.latest}</>}
          <div style={{ marginTop: 8 }}><button className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} onClick={() => setTab('event')}>See the text log</button></div>
        </div>
      )}
      <div role="tablist" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 16 }}>{tabBtn('week', 'Weekly schedule')}{tabBtn('event', 'Single-event texts')}{tabBtn('players', 'Players')}{tabBtn('recap','Daily recap')}{tabBtn('vision','BARn Vision')}</div>
      {tab === 'vision' ? <VisionAdmin /> : tab === 'recap' ? <RecapDesk /> : tab === 'week' ? <AdminWeek /> : tab === 'event' ? <EventTexts /> : <AdminPlayers />}
    </div>
  );
}

type Copy={highlightLinks?:string[];held?:boolean;artError?:boolean;artReady?:boolean;notes?:string;scene?:string;summary?:string;target?:string;headline:string;sub:string;quip:string;roast:string;which:number;art?:string};
type Edition=Recap & {step?:number;artPending?:boolean;canSchedule?:boolean;choices?:{uid:number;username:string;played:boolean;selected:boolean}[];history?:{username:string;state:string}[];remaining?:{uid:number;username:string}[];listKey?:string;optional?:{uid:number;username:string;selected:boolean}[];building?:boolean;buildStage?:string;buildFailure?:string;reviewCode?:string;writer:boolean;artist:boolean;mediaStatus:string;players:string[];state:string;copy?:Copy;image:string;imageHash:string;version:string;message:string};
function RecapDesk(){
  const {apiFetch}=useAuth();
  const [date,setDate]=useState('');
  const [data,setData]=useState<Edition|null>(null);
  const [copy,edit]=useState<Copy>();
  const [pendingClip,setPendingClip]=useState('');
  const clipURL=highlightURL(pendingClip);
  const clips=copy?.highlightLinks||[];
  const duplicate=!!clipURL&&clips.includes(clipURL);
  const [confirm,setConfirm]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [previewHash,setPreviewHash]=useState('');
  const [sample,setSample]=useState('');
  const dirty=!!pendingClip.trim()||JSON.stringify(copy)!==JSON.stringify(data?.copy);
  function change(patch:Partial<Copy>){setSample('');setConfirm('');edit(c=>c&&({...c,...patch}));}
  async function run(action:string,day=date,extraIds?:number[]){
    if(busy)return;
    setBusy(true);setError('');setConfirm('');
    try{
      const result=await apiFetch<Edition>('/api/recap/admin',{method:'POST',body:JSON.stringify({date:day||undefined,action,extraIds,listKey:data?.listKey,names:data?.remaining?.filter(p=>extraIds?.includes(p.uid)).map(p=>p.username),confirm:action===confirm,players:data?.players,version:data?.version,imageHash:action==='artwork'&&sample?previewHash:data?.imageHash,copy:['save','summary','artwork'].includes(action)||(action==='back'&&data?.step===2)?copy:undefined})});
      if(action==='skip'||action==='restore')setPendingClip('');
      setExtraIds(result.choices?.filter(p=>p.selected).map(p=>p.uid)||[]);setPicking(false);selectPanel('');setData(result);edit(result.copy);setDate(result.date);setSample('');
    }catch(e){setError(e instanceof Error?e.message:'Could not load recap');}
    finally{setBusy(false);}
  }
  const previewRef=useRef<HTMLElement>(null);
  const [drawing,setDrawing]=useState(false);
  async function previewArt(patch:Partial<Copy>){
    if(!copy)return;
    const updated={...copy,...patch};
    setConfirm('');setBusy(true);setError('');
    try{
      const result=await apiFetch<{image:string;imageHash:string}>('/api/recap/admin',{method:'POST',body:JSON.stringify({date,action:'mockup',version:data?.version,copy:updated})});
      edit(updated);setPreviewHash(result.imageHash);setSample(result.image);selectPanel('');
      requestAnimationFrame(()=>previewRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}));
    }catch(e){
      change(patch);
      setError((e instanceof Error?e.message:'Preview failed.')+' Use Preview cover to retry without regenerating.');
    }finally{setBusy(false)}
  }
  function draw(){
    if(busy||!copy)return;
    const scene=copy.scene?.trim()||('Illustrate this pickleball recap as a playful action scene. '+[copy.headline,copy.sub,copy.quip,copy.roast].join(' ')).slice(0,350);
    void generate('illustrate',{scene});
  }
  async function upload(file:File,writing:Partial<Copy>={}){
    setBusy(true);setConfirm('');setError('');
    try{
      const img=await createImageBitmap(file);
      const canvas=document.createElement('canvas');
      canvas.width=1056;canvas.height=704;
      const s=Math.max(1056/img.width,704/img.height);
      canvas.getContext('2d')!.drawImage(img,(1056-img.width*s)/2,(704-img.height*s)/2,img.width*s,img.height*s);
      img.close();
      for(const quality of [.85,.7,.55,.4,.25,.15]){
        const art=canvas.toDataURL('image/jpeg',quality);
        if(art.length<90000){await previewArt({...writing,art});return;}
      }
      throw Error();
    }catch{setError(writing.summary?'The text is ready. Try Generate new artwork again.':'Try another JPG or PNG.');}finally{setBusy(false);}
  }
  const scenes=['Eviction','Throne','Line call','Trophy','Missed smash','Partner mix-up','Net mishap','Diving save'];
  function sceneIndex(prompt:string){
    const found=[/key|evict|rent/i,/king|throne|crown/i,/line|recount|out of bounds/i,/trophy|award|medal/i,/smash|overhead|whiff|miss/i,/partner|middle|yours|mine/i,/net|tangle/i,/div|save|fly|superman/i].findIndex(re=>re.test(prompt));
    return found<0?((copy?.which??0)+1)%8:found;
  }
  const [writingBoth,setWritingBoth]=useState(false);
  async function generate(action:string,extra:object={}){
    if(busy)return;
    const combined=action==='both';
    let writing:Partial<Copy>={};
    setWritingBoth(combined);
    setDrawing(action==='illustrate');setBusy(true);setError('');setConfirm('');
    try{
      if(combined){
        writing=await apiFetch<Partial<Copy>>('/api/recap/admin',{method:'POST',body:JSON.stringify({
          date,version:data?.version,action:'write',notes:copy?.notes||'',target:copy?.target||data?.stats[0]?.player,
          tone:'normal',previous:copy?.roast
        })});
        change(writing);
        if(!writing.scene?.trim())throw Error('No illustration prompt returned.');
        action='illustrate';
        extra={scene:writing.scene};
        setDrawing(true);
      }
      let result=await apiFetch<Copy&{image:string;job?:string}>('/api/recap/admin',{method:'POST',body:JSON.stringify({date,action,version:data?.version,...extra})});
      if(action==='illustrate'&&result.job){
        const job=result.job;
        for(let i=0;i<50;i++){
          await new Promise(resolve=>setTimeout(resolve,2000));
          const next=await apiFetch<{art?:string}>('/api/recap/admin',{method:'POST',body:JSON.stringify({date,action:'imageResult',job})});
          if(next.art){result.art=next.art;break;}
        }
        if(!result.art)throw Error('Illustration timed out.');
      }
      if(action==='mockup'){setSample(result.image);selectPanel('');}
      else if(action==='illustrate'&&result.art){
        const bytes=Uint8Array.from(atob(result.art.split(',')[1]),ch=>ch.charCodeAt(0));
        await upload(new File([bytes],'scene.png',{type:'image/png'}),writing);
      }
      else if(action==='illustrate')throw Error('No image returned. Please try again.');
      else {
        change(result);selectPanel('');
        if(action==='write')setData(d=>d&&({...d,buildStage:'rewritten'}));
      }
    }catch(e){
      if(combined&&writing.summary){selectPanel('');setError('Your new text is ready. Use Generate new artwork to retry the illustration.');}
      else setError(e instanceof Error?e.message:'Generation failed');
    }finally{setBusy(false);setDrawing(false);setWritingBoth(false)}
  }
  function rewrite(tone:number,all=false){
    if(!data||!copy)return;
    const p=data.stats.find(x=>x.player===copy.target)||data.stats[0];
    const who=p.player,record=p.w+'–'+p.l;
    if(data.writer){
      void generate('write',{notes:copy.notes,target:who,tone:['friendly','normal','hard'][tone],previous:copy.roast});
      return;
    }
    const hard=[
      !p.w?who+' went '+record+'. At some point that stops being a losing streak and starts being an open house for the win column.':
      !p.l?who+' went '+record+'. Apparently the toughest opponent was finding a way to bring it up without being asked.':
      p.diff<0&&p.w>p.l?who+' went '+record+' and still got outscored by '+(-p.diff)+'. That’s not a winning record. That’s accounting fraud with a paddle.':
      p.w>p.l?who+' went '+record+'. We checked the tape to see what went wrong in the losses. Turns out the other guys hit it back.':
      who+' went '+record+'. Good news for the partners. The witness protection program is taking applications.',
      p.closeL?who+' dropped '+p.closeL+' close game'+(p.closeL===1?'':'s')+'. Put the ball in '+who+'’s hands when it matters. Especially if you’re on the other team.':
      who+' gave up '+p.pa+' points. Somewhere a turnstile just got its job back.',
      p.diff<0?who+' finished '+p.diff+' on points. The other side owes '+who+' a thank-you card and half the winnings.':
      who+' finished +'+p.diff+' on points. Still a long way short of the number of times we’re going to hear about it.',
      who+' put up '+p.pf+' points. The documentary is already in production. The rest of us have declined to be interviewed.'
    ];
    const lines=tone===2?hard:tone===1?[who+' went '+record+'. The postgame press conference is now longer than the actual games.',who+' finished '+record+'. The paddle has declined to comment.']:[who+' wrapped up at '+record+'. Plenty to build on for the rematch.',who+' put '+p.pf+' points on the board. See you back at the BARn.'];
    const roast=lines[(lines.indexOf(copy.roast)+1)%lines.length];
    const top=data.stats[0];
    const summary=[copy.notes?.trim(),top.player+' led on win percentage at '+top.w+'–'+top.l+'.',...data.awards].filter(Boolean).join(' ').slice(0,850);
    selectPanel('');change(all?{roast,summary,headline:who+' in the spotlight',sub:who+' finished '+record+' with '+p.pf+' points.',quip:roast.length<=110?roast:'The press conference will be held in the parking lot.',which:copy.art||copy.artReady?copy.which:sceneIndex(copy.scene||copy.notes||'')}:{roast});
  }
  async function copyPrompt(){
    if(!copy||!data)return;
    const prompt='Write a witty BARn Boys pickleball newspaper recap for '+date+'. Give a short headline, caption, summary and sharp roast targeting '+(copy.target||data.stats[0].player)+' based on actual play. Notes: '+(copy.notes||'none')+'. Records: '+data.stats.map(p=>p.player+' '+p.w+'-'+p.l+' margin '+p.diff).join(', ')+'. Also generate a 3:2 landscape vintage halftone editorial cartoon, visible player names on shirts only, adult pickleball players inside a timber barn. Scene: '+(copy.scene||copy.notes||copy.headline);
    try{await navigator.clipboard.writeText(prompt);setError('Prompt copied. Paste it in ChatGPT, then upload the illustration here.');}catch{window.prompt('Copy your ChatGPT prompt',prompt)}
  }
  useEffect(()=>{void run('preview',new URLSearchParams(window.location.search).get('day')||'');},[]);
  useEffect(()=>{
    if((!data?.building&&data?.state!=='scheduled')||busy||dirty||error)return;
    const timer=setTimeout(()=>void run('preview',date),data?.state==='scheduled'?30000:5000);
    return ()=>clearTimeout(timer);
  },[data,busy,dirty,date,error]);
  const [picking,setPicking]=useState(false);
  const [extraIds,setExtraIds]=useState<number[]>([]);
  const [panel,selectPanel]=useState('');
  const locked=data?.state==='approved';
  const additional=data?.remaining?.filter(p=>extraIds.includes(p.uid))||[];
  const draft=data?.state==='draft';
  const scheduled=data?.state==='scheduled';
  const step=data?.step||1;
  const row={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap' as const};
  const stack={display:'grid',gap:12,minWidth:0,gridTemplateColumns:'minmax(0,1fr)'};
  const line={borderTop:'1px solid var(--line)',paddingTop:14};
  function toggle(name:string){setPicking(false);selectPanel(panel===name?'':name);setConfirm('');setError('')}
  function discard(){setPendingClip('');setPicking(false);edit(data?.copy);setSample('');setConfirm('');setError('');selectPanel('')}
  return <section style={{...stack,gap:18,marginTop:24}}>
    <header style={{...row,justifyContent:'space-between'}}>
      <h2>The BARn Burner</h2>
      <div style={row}>
        <input aria-label="Play date" className="settings-input" style={{width:'auto'}} type="date" value={date} disabled={busy} onChange={e=>{
          const day=e.target.value;
          if(dirty&&!window.confirm('Discard these edits and switch dates?'))return;
          discard();setDate(day);setData(null);edit(undefined);
          if(day&&day.length===10)void run('preview',day);
        }}/>
        {!dirty&&<button className="btn btn-secondary btn-sm" disabled={busy||!date} onClick={()=>run('preview')}>Refresh</button>}
      </div>
    </header>
    {!data&&<p role="status">{busy?'Loading recap…':error||'Choose a play date.'}</p>}
    {data&&<>
      {(draft||scheduled)&&copy?<article style={{...stack,gap:20,maxWidth:820,width:'100%',margin:'auto'}}>
        <ol aria-label="Recap progress" style={{display:'grid',gridTemplateColumns:'repeat(4,minmax(0,1fr))',gap:4,listStyle:'none'}}>
          {['Summary','Artwork','Recipients','Delivery'].map((label,i)=><li key={label} aria-current={step===i+1?'step':undefined}
            style={{padding:'10px 0',textAlign:'center',borderRadius:6,fontWeight:600,fontSize:'clamp(11px,2vw,14px)',background:step===i+1?'var(--green)':step>i+1?'var(--green-light)':'var(--gray-100)',color:step===i+1?'white':'var(--green)'}}>
            {step>i+1?'✓':i+1} {label}</li>)}
        </ol>
        {error&&<p role="alert" style={{color:'var(--danger)'}}>{error}</p>}
        {data.building?<p role="status" style={{padding:20,background:'var(--green-light)'}}>{data.artPending?'Summary approved. Creating your illustration…':'Writing the summary and roast…'} This page refreshes automatically.</p>:scheduled?<div style={stack}>
          <h2>Scheduled for 3 PM Central</h2>
          <p>{date} · {data.players.join(', ')}</p>
          <RecapClips links={copy.highlightLinks}/>
          <p>Only the approved list can receive this recap. Anyone who opts out will be skipped.</p>
          <button disabled={busy} className="btn btn-secondary" onClick={()=>run('cancel')}>Cancel scheduled send &amp; edit recipients</button>
        </div>:<>
          {step===1&&<>
            <h2>Review the summary &amp; roast</h2>
            {data.buildStage==='failed'&&!dirty&&!busy&&<div role="alert">
              <p>Automatic writing failed{data.buildFailure?' ('+data.buildFailure+')':''}. Your draft is still available.</p>
              {data.writer&&<button className="btn btn-secondary" onClick={()=>run('retryWriting')}>Retry automatic writing</button>}
            </div>}
            {dirty&&<button className="btn btn-secondary" disabled={busy||!!pendingClip.trim()} onClick={()=>run('save')}>Save private draft</button>}
            {busy&&<p role="status">Working on your draft…</p>}
            <div style={{...stack,lineHeight:1.5}}>
              <strong>{copy.headline}</strong><p style={{whiteSpace:"pre-wrap"}}>{copy.summary||data.headline}</p>
              {copy.roast&&<div style={{paddingLeft:14,borderLeft:'3px solid var(--yellow)'}}><strong>Roast of the day</strong><p>{copy.roast}</p></div>}
              <small>Cover lines · {copy.sub} {copy.quip}</small>
            </div>
            <button className="btn btn-secondary" disabled={busy} onClick={()=>toggle('Write')}>{panel?'Close editor':'Edit or rewrite'}</button>
            {panel==='Write'&&<fieldset disabled={busy} style={{...stack,border:0}}>
        <label>{data.writer?'What happened today?':'Notable plays · copied into the summary when you rewrite all'}
          <textarea className="settings-input" style={{width:'100%',height:90}} maxLength={500} placeholder="Dan called mine, then watched the ball land between his shoes." value={copy.notes||''} onChange={e=>change({notes:e.target.value})}/></label>
        <small>{data.writer?'Choose a rewrite below to apply your notes. Artwork waits for approval.':'Local writer · use publishable notes only. Copy a prompt to ChatGPT for free-form directions.'}</small>
        <label>Roast target <select className="settings-input" value={copy.target||''} onChange={e=>change({target:e.target.value})}><option value="">Leader · {data.stats[0]?.player}</option>{data.stats.map(p=><option key={p.player}>{p.player}</option>)}</select></label>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          {['Tone down','New roast','Go harder','Rewrite text only'].map((label,i)=><button key={label} className="btn btn-secondary btn-sm" onClick={()=>rewrite(i===3?1:i,i===3)}>{label}</button>)}
        </div>

                <details><summary style={{cursor:'pointer'}}>Edit the summary, roast and headline</summary><div style={{...stack,marginTop:12}}>
        <label>Daily summary<textarea className="settings-input" style={{width:'100%',height:320}} maxLength={6000} value={copy.summary||''} onChange={e=>change({summary:e.target.value})}/></label>
        {(['headline','sub','quip','roast'] as const).map((key,i)=><label key={key}>{['Cover headline','Score line','Cover caption','Roast · leave blank to omit'][i]}
          <textarea className="settings-input" style={{width:'100%',height:i===3?90:58}} maxLength={[65,110,110,600][i]} value={copy[key]} onChange={e=>change({[key]:e.target.value})}/></label>)}

                  <button className="btn btn-secondary btn-sm" onClick={copyPrompt}>Copy prompt for use outside the site</button>
                </div></details>

            </fieldset>}
            <fieldset disabled={busy} style={{...stack,...line,borderLeft:0,borderRight:0,borderBottom:0}}>
              <legend style={{fontWeight:700}}>Add video highlights (optional)</legend>
              <small>Use clips you are happy for all signed-in players to see. The recap shows links after approval. It does not change file access or send a separate text.</small>
              <RecapClips links={clips} remove={i=>change({highlightLinks:clips.filter((_,index)=>index!==i)})}/>
              {clips.length<maxClips&&<>
                <label>Google Drive or YouTube video link
                  <input className="settings-input" style={{width:'100%'}} value={pendingClip} type="url" autoComplete="off" maxLength={512}
                    placeholder="Paste a video link" onChange={e=>setPendingClip(e.target.value)}/>
                </label>
                {pendingClip.trim()&&<div style={row}>
                  {clipURL&&!duplicate?<><a className="btn btn-secondary btn-sm" href={clipURL} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Preview clip ↗</a>
                    <button type="button" className="btn btn-primary btn-sm" onClick={()=>{change({highlightLinks:[...clips,clipURL]});setPendingClip('')}}>Include clip</button></>:
                    <small role="alert">{duplicate?'Clip already included.':'Paste a Drive file link or a YouTube video link. Leave out private camera links and access keys.'}</small>}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setPendingClip('')}>Clear</button>
                </div>}
              </>}
              {pendingClip.trim()&&<small>Include the clip or clear the link before saving or approving.</small>}
            </fieldset>
            <label>Artwork direction (optional)<textarea className="settings-input" maxLength={350} placeholder="Describe the scene or let the recap guide it" value={copy.scene||''} onChange={e=>change({scene:e.target.value})}/></label>
            <div style={{...row,...line,justifyContent:'space-between'}}>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={()=>run('skip')}>Skip day</button>
              <button className="btn btn-primary" disabled={busy||!!pendingClip.trim()||!copy.headline.trim()} onClick={()=>run('summary')}>{copy.art||copy.artReady?'Approve summary & review saved artwork →':'Approve summary & generate artwork →'}</button>
            </div>
          </>}
          {step===2&&<>
            <h2>Review the artwork</h2>
            <RecapClips links={copy.highlightLinks}/>
            {copy.artError&&!sample&&<p role="alert">AI artwork was unavailable. This is a house illustration. Regenerate or choose another.</p>}
            <figure ref={previewRef}><img src={sample||data.image} alt="Private recap cover" style={{display:'block',width:'100%',maxWidth:500,margin:'auto',borderRadius:8}}/></figure>
            <div style={row}>
              {data.artist&&<button className="btn btn-secondary" disabled={busy} onClick={draw}>Regenerate artwork</button>}
              <button className="btn btn-secondary" disabled={busy} onClick={()=>toggle('Artwork')}>{panel?'Close options':'Art options'}</button>
            </div>
            {panel==='Artwork'&&<fieldset disabled={busy} style={{...stack,border:0}}>
        <label>Illustration prompt (optional)<textarea className="settings-input" style={{width:'100%',height:65}} maxLength={350} placeholder="Leave blank to use the recap, or describe a new scene." value={copy.scene||''} onChange={e=>change({scene:e.target.value})}/></label>
        {data.artist&&<button className="btn btn-secondary" onClick={draw}>{drawing?'Generating…':'Generate new artwork'}</button>}

                <details open={!data.artist}><summary style={{cursor:'pointer'}}>House scenes &amp; uploads</summary><div style={{...stack,marginTop:12}}>
        <label>House scene <select className="settings-input" value={copy.art?'custom':copy.which} onChange={e=>void previewArt({which:Number(e.target.value),art:undefined})}>{copy.art&&<option value="custom" disabled>Custom artwork</option>}{scenes.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
        <button className="btn btn-secondary" onClick={()=>void previewArt({which:(copy.which+1)%scenes.length,art:undefined})}>Next house scene</button>
        <label>Custom illustration · landscape JPG or PNG, cropped to 3:2 <input style={{maxWidth:'100%'}} type="file" accept="image/jpeg,image/png" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value=''}}/></label>

                </div></details>

            </fieldset>}
            <div style={{...row,...line,justifyContent:'space-between'}}>
              <button className="btn btn-secondary" disabled={busy} onClick={()=>run('back')}>← Summary</button>
              {dirty&&!sample?<button className="btn btn-primary" disabled={busy} onClick={draw}>Generate updated artwork</button>:
              <button className="btn btn-primary" disabled={busy} onClick={()=>run('artwork')}>Approve artwork &amp; choose recipients →</button>}
            </div>
          </>}
          {step===3&&<>
            <h2>Choose recipients · {extraIds.length} selected</h2>
            <RecapClips links={copy.highlightLinks}/>
            {copy.held&&<p role="alert">Scheduled send held. Review the recipient list and choose when to send again.</p>}
            <p>Only subscribed players with texts enabled who haven’t already been sent this recap are listed.</p>
            {[true,false].map(played=>{
              const group=data.choices?.filter(p=>p.played===played)||[];
              return <fieldset key={String(played)} disabled={busy} style={{...stack,border:'1px solid var(--line)',borderRadius:10,padding:14}}>
                <legend style={{fontWeight:600}}>{played?'Played that day':'Other subscribers'}</legend>
                {!group.length&&<small>No eligible subscribers</small>}
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8}}>
                  {group.map(p=><label key={p.uid} style={{...row,padding:10,minHeight:44,borderRadius:6,background:extraIds.includes(p.uid)?'var(--green-light)':'var(--gray-100)'}}>
                    <input type="checkbox" checked={extraIds.includes(p.uid)} style={{width:19,height:19,accentColor:'var(--green)'}}
                      onChange={e=>setExtraIds(e.target.checked?[...extraIds,p.uid]:extraIds.filter(id=>id!==p.uid))}/>{p.username}
                  </label>)}
                </div>
              </fieldset>
            })}
            <div style={{...row,...line,justifyContent:'space-between'}}>
              <button className="btn btn-secondary" disabled={busy} onClick={()=>run('back')}>← Artwork</button>
              <button className="btn btn-primary" disabled={busy||!extraIds.length} onClick={()=>run('recipients',date,extraIds)}>Review delivery →</button>
            </div>
          </>}
          {step===4&&<>
            <h2>Send to {data.players.length} {data.players.length===1?'subscriber':'subscribers'}</h2>
            <p>{data.players.join(', ')}</p>
            <small>{date} · {data.mediaStatus} · Review code {data.reviewCode}</small>
            <RecapClips links={copy.highlightLinks}/>
            {!!copy.highlightLinks?.length&&<small>These links appear in the signed-in recap. Go back to Summary to change them.</small>}
            <details><summary style={{cursor:'pointer'}}>Review approved recap</summary><p style={{whiteSpace:"pre-wrap"}}>{copy.summary}</p><p>{copy.roast}</p>
              <img src={data.image} alt="Approved cover" style={{width:'100%',maxWidth:450}}/></details>
            {!confirm?<><div style={row}>
              <button className="btn btn-primary" disabled={busy||!data.players.length} onClick={()=>setConfirm('send')}>Send now</button>
              <button className="btn btn-primary" disabled={busy||!data.canSchedule||!data.players.length} onClick={()=>setConfirm('schedule')}>Schedule for 3 PM Central</button>
            </div>
            {!data.canSchedule&&<small>Scheduling is available before 3 PM Central on the play date only.</small>}
            <div style={{...line,...row,justifyContent:'space-between'}}>
              <button className="btn btn-secondary" disabled={busy} onClick={()=>run('back')}>← Recipients</button>
              <button className="btn btn-secondary" disabled={busy} onClick={()=>setConfirm('test')}>Test to me</button>
            </div></>:<div role="alert" style={stack}>
              <strong>{confirm==='test'?'Send a test only to Cliff?':(confirm==='schedule'?'Approve delivery at 3 PM Central on '+date:'Publish and text now')+' to '+data.players.join(', ')+'?'}</strong>
              <div style={row}>
                <button className="btn btn-secondary" onClick={()=>setConfirm('')}>Cancel</button>
                <button className="btn btn-primary" disabled={busy} onClick={()=>run(confirm)}>{confirm==='schedule'?'Confirm 3 PM delivery':confirm==='test'?'Confirm test':'Confirm and send now'}</button>
              </div>
            </div>}
          </>}
          {busy&&<p role="status">{drawing?'Generating artwork…':'Working…'}</p>}
        </>}
      </article>:
      data.building?<div role="status" style={{...stack,padding:22,background:'var(--green-light)',borderRadius:10}}>
        <strong>Preparing your private recap…</strong>
        <p>The summary, roast and illustration will appear here automatically. No texts have been sent.</p>
      </div>:<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,330px),1fr))',gap:24,alignItems:'start'}}>
        {data.image&&<figure ref={previewRef} style={{minWidth:0,textAlign:'center'}}>
          <img alt={sample?'Private sample cover':'Recap cover'} src={sample||data.image} style={{display:'block',width:'100%',maxWidth:480,borderRadius:8,margin:'auto'}}/>
          {dirty&&<figcaption style={{marginTop:6,fontSize:13}}>{sample?'Private preview':'Previous cover · preview to update'}</figcaption>}
        </figure>}
        <div style={{...stack,gap:16}}>
          <div role="status" style={row}>
            <span className="badge badge-green">{draft?'Private draft':locked?'Approved · locked':data.state==='skipped'?'Skipped':data.state}</span>
            <small>{draft?'Manual approval only':locked?'This recap is locked. Add recipients sends the original. Edits are practice only.':'Automatic texts off'}</small>
          </div>
          {draft&&!dirty&&data.buildStage==='failed'&&<p role="alert">AI generation failed. Use Edit recap and Change artwork to retry.</p>}
          {draft&&!dirty&&data.buildStage==='fallback'&&!copy?.art&&<p>Using a house illustration. Choose Change artwork to retry AI.</p>}
          {data.message&&<p>{data.message}</p>}
          {error&&<p role="alert">{error}</p>}
          {data.state==='skipped'&&<button className="btn btn-secondary" disabled={busy} onClick={()=>run('restore')}>Restore private draft</button>}
          {copy&&(draft||locked)&&<>
            {!panel&&<>
              <p style={{lineHeight:1.55,whiteSpace:'pre-wrap'}}>{copy.summary||data.headline}</p>
              {locked&&<RecapClips links={copy.highlightLinks}/>}
              {copy.roast&&<div style={{borderLeft:'3px solid var(--yellow)',paddingLeft:14,lineHeight:1.5}}><strong>Roast of the day</strong><p>{copy.roast}</p></div>}
            </>}
            {locked&&!dirty&&!panel&&data.remaining&&<div style={{...stack,...line}}>
              <details><summary style={{cursor:'pointer'}}>Text history · {data.history?.length||0}</summary>
                {data.history?.map((p,i)=><div key={i} style={{...row,justifyContent:'space-between',paddingTop:6}}>
                  <span>{p.username}</span><small>{p.state==='claimed'?'Pending':p.state}</small></div>)}
                <small>Sent means accepted by the messaging service. Prior attempts are excluded.</small>
              </details>
              {!data.remaining.length?<small>No additional subscribers available.</small>:<>
                <button className="btn btn-primary" disabled={busy} aria-expanded={picking} onClick={()=>{
                  setPicking(!picking);setExtraIds([]);setConfirm('');setError('');
                }}>{picking?'Cancel selection':'Add recipients'}</button>
                {picking&&<>
                  <small>Only selected subscribers get the original approved recap. Choose people who want this day’s recap.</small>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(125px,1fr))',gap:6}}>
                    {data.remaining.map(p=><label key={p.uid} style={{...row,minHeight:40}}>
                      <input type="checkbox" style={{width:19,height:19}} disabled={busy} checked={extraIds.includes(p.uid)}
                        onChange={e=>{setConfirm('');setExtraIds(e.target.checked?[...extraIds,p.uid]:extraIds.filter(id=>id!==p.uid))}}/>{p.username}
                    </label>)}
                  </div>
                  {confirm==='additional'?<div role="alert" style={stack}>
                    <strong>Text the approved {date} recap only to {additional.map(p=>p.username).join(', ')}?</strong>
                    <div style={row}>
                      <button className="btn btn-secondary" disabled={busy} onClick={()=>setConfirm('')}>Back</button>
                      <button className="btn btn-primary" disabled={busy||!additional.length} onClick={()=>run('additional',date,extraIds)}>Confirm and send to {additional.length}</button>
                    </div>
                  </div>:<button className="btn btn-primary" disabled={busy||!additional.length} onClick={()=>setConfirm('additional')}>Review selection ({additional.length})</button>}
                </>}
              </>}
            </div>}
            {!picking&&<details open={dirty||!!panel}><summary style={{cursor:'pointer',fontWeight:600}}>Practice edits · preview only</summary>
            <div style={{...row,marginTop:12}}>
              {data.artist&&!panel&&<button className="btn btn-secondary btn-sm" disabled={busy} onClick={draw}>{drawing?'Generating…':'Generate new artwork'}</button>}
              {['Write','Artwork'].map(name=><button key={name} className={'btn btn-sm '+(panel===name?'btn-primary':'btn-secondary')} disabled={busy} aria-expanded={panel===name} onClick={()=>toggle(name)}>{panel===name?'Back to preview':name==='Write'?'Edit recap':'Art options'}</button>)}
            </div>
            {panel&&<fieldset disabled={busy} style={{...stack,border:0,padding:0}}>
              {panel==='Write'?<>
        <label>{data.writer?'What happened today?':'Notable plays · copied into the summary when you rewrite all'}
          <textarea className="settings-input" style={{width:'100%',height:90}} maxLength={500} placeholder="Dan called mine, then watched the ball land between his shoes." value={copy.notes||''} onChange={e=>change({notes:e.target.value})}/></label>
        <small>{data.writer?'Include any ideas for the picture here. The AI uses your notes and scores to create a private preview.':'Local writer · use publishable notes only. Copy a prompt to ChatGPT for free-form directions.'}</small>
        <label>Roast target <select className="settings-input" value={copy.target||''} onChange={e=>change({target:e.target.value})}><option value="">Leader · {data.stats[0]?.player}</option>{data.stats.map(p=><option key={p.player}>{p.player}</option>)}</select></label>
        {data.writer&&data.artist&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>generate('both')}>
          {writingBoth?(drawing?'2 of 2 · Creating artwork…':'1 of 2 · Writing recap…'):'Generate summary & artwork'}
        </button>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          {['Tone down','New roast','Go harder','Rewrite text only'].map((label,i)=><button key={label} className="btn btn-secondary btn-sm" onClick={()=>rewrite(i===3?1:i,i===3)}>{label}</button>)}
        </div>

                <details><summary style={{cursor:'pointer'}}>Edit text by hand</summary><div style={{...stack,marginTop:12}}>
        <label>Daily summary<textarea className="settings-input" style={{width:'100%',height:320}} maxLength={6000} value={copy.summary||''} onChange={e=>change({summary:e.target.value})}/></label>
        {(['headline','sub','quip','roast'] as const).map((key,i)=><label key={key}>{['Cover headline','Score line','Cover caption','Roast · leave blank to omit'][i]}
          <textarea className="settings-input" style={{width:'100%',height:i===3?90:58}} maxLength={[65,110,110,600][i]} value={copy[key]} onChange={e=>change({[key]:e.target.value})}/></label>)}

                  <button className="btn btn-secondary btn-sm" onClick={copyPrompt}>Copy prompt for use outside the site</button>
                </div></details>
              </>:<>
        <label>Illustration prompt (optional)<textarea className="settings-input" style={{width:'100%',height:65}} maxLength={350} placeholder="Leave blank to use the recap, or describe a new scene." value={copy.scene||''} onChange={e=>change({scene:e.target.value})}/></label>
        {data.artist&&<button className="btn btn-secondary" onClick={draw}>{drawing?'Generating…':'Generate new artwork'}</button>}

                <details open={!data.artist}><summary style={{cursor:'pointer'}}>House scenes &amp; uploads</summary><div style={{...stack,marginTop:12}}>
        <label>House scene <select className="settings-input" value={copy.art?'custom':copy.which} onChange={e=>void previewArt({which:Number(e.target.value),art:undefined})}>{copy.art&&<option value="custom" disabled>Custom artwork</option>}{scenes.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
        <button className="btn btn-secondary" onClick={()=>void previewArt({which:(copy.which+1)%scenes.length,art:undefined})}>Next house scene</button>
        <label>Custom illustration · landscape JPG or PNG, cropped to 3:2 <input style={{maxWidth:'100%'}} type="file" accept="image/jpeg,image/png" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value=''}}/></label>

                </div></details>
              </>}
            </fieldset>}
            </details>}
            {busy&&<p role="status">{drawing?'Creating your illustration. Keep this page open for a minute while the cover updates.':'Working…'}</p>}
            {dirty&&<div style={{...row,...line}}>
              {!sample&&<button className="btn btn-secondary btn-sm" disabled={busy||!copy.headline.trim()} onClick={()=>generate('mockup',{copy})}>Preview cover</button>}
              {draft&&<button className="btn btn-primary" disabled={busy||!copy.headline.trim()} onClick={()=>run('save')}>Save private draft</button>}
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={discard}>Discard edits</button>
            </div>}
          </>}
        </div>
      </div>}
      {!!data.stats.length&&<details style={line}><summary style={{cursor:'pointer',fontWeight:600}}>Game stats &amp; awards</summary>
        <div style={{marginTop:12}}><Breakdown data={{...data,roast:'',summary:'',published:false}}/></div>
      </details>}
    </>}
    <details style={line}><summary style={{cursor:'pointer',fontWeight:600}}>Manage text subscriptions</summary>
      <SubscriptionPanel refresh={()=>{setConfirm('');if(!dirty&&!busy)void run('preview')}} />
    </details>
  </section>;
}

type Member={uid:number;username:string;version:string;state:string};
type Roster={rows:Member[];changed:number};
function SubscriptionPanel({refresh}:{refresh:()=>void}){
  const {apiFetch}=useAuth();
  const [rows,setRows]=useState<Member[]>([]);
  const [picked,setPicked]=useState<number[]>([]);
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const available=rows.filter(p=>p.state==='Available');
  const selected=available.filter(p=>picked.includes(p.uid));
  const subscribed=rows.filter(p=>p.state==='Subscribed');
  const excluded=rows.filter(p=>!['Available','Subscribed'].includes(p.state));
  function choose(ids:number[]){setPicked(ids);setConfirmed(false);setMessage('');}
  async function request(save=false){
    if(busy || (save && (!selected.length||!confirmed)))return;
    setBusy(true);setMessage('');
    try{
      const result=await apiFetch<Roster>('/api/recap/admin',{method:'POST',body:JSON.stringify(save?
        {action:'subscribe',confirmed,selected:selected.map(({uid,version})=>({uid,version}))}:{action:'subscriptions'})});
      setRows(result.rows);choose([]);
      if(save){
        setMessage('Subscribed '+result.changed+' of '+selected.length+'. '+(result.changed<selected.length?'Changed accounts were skipped. ':'')+'No texts sent.');
        refresh();
      }
    }catch{setMessage('Could not verify subscriptions. Refresh the list before trying again.');setConfirmed(false);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void request();},[]);
  return <section className="card" style={{padding:16,display:'grid',gap:12}}>
    <h3>Daily recap subscriptions</h3>
    <p>{subscribed.length} subscribed · {available.length} available · {excluded.length} excluded</p>
    <p>Choose everyone who agreed to receive daily recap texts. Scheduling permission alone doesn’t count.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
      <button className="btn btn-secondary" disabled={busy||!available.length} onClick={()=>choose(available.map(p=>p.uid))}>Select all eligible players</button>
      <button className="btn btn-secondary" disabled={busy||!picked.length} onClick={()=>choose([])}>Clear</button>
      <button className="btn btn-secondary" disabled={busy} onClick={()=>request()}>Refresh list</button>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:4}}>
      {available.map(p=><label key={p.uid} style={{display:'flex',alignItems:'center',gap:8,minHeight:44}}>
        <input type="checkbox" disabled={busy} checked={picked.includes(p.uid)} style={{width:20,height:20}}
          onChange={e=>choose(e.target.checked?[...picked,p.uid]:picked.filter(id=>id!==p.uid))}/>{p.username}</label>)}
    </div>
    {subscribed.length>0&&<p>Subscribed · {subscribed.map(p=>p.username).join(', ')}</p>}
    {excluded.length>0&&<details><summary>Excluded players ({excluded.length})</summary>
      {excluded.map(p=><p key={p.uid}>{p.username} · {p.state}</p>)}
      <small>Players who opted out can subscribe again themselves under Results.</small>
    </details>}
    {!!picked.length&&<>
      <strong>Selected · {selected.map(p=>p.username).join(', ')}</strong>
      <label style={{display:'flex',gap:10,alignItems:'center'}}><input type="checkbox" style={{width:22,height:22,flexShrink:0}} disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm each selected player agreed to receive daily recap texts at their current number.</label>
    </>}
    <button className="btn btn-primary" disabled={busy||!confirmed||!picked.length} onClick={()=>request(true)}>Subscribe selected players ({picked.length})</button>
    <small>Applies to future recaps only. Saving sends no text.</small>
    {message&&<p role="status">{message}</p>}
  </section>;
}
