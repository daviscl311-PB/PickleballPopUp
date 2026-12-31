import CourtRemote from './CourtRemote';
import './gameday.css';
import ProjectedLineup from './ProjectedLineup';
import { useState, useEffect, useRef, FormEvent } from 'react';
import { useParams, useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../hooks/useApi';
import { wasPlayed, type Game, type Player, type ChatMessage, type SubGame } from '../types';
import { Clock, CheckCircle2, Trophy, Trash2, ArrowLeft, MessageSquare, ChevronDown, ChevronUp, Play, Square, Users } from 'lucide-react';
import TeamPickerModal from '../components/TeamPickerModal';
import ScoreEntryModal from '../components/ScoreEntryModal';
import LiveGameTimer from '../components/LiveGameTimer';
import SessionTimer from '../components/SessionTimer';

function formatTime(t: string | undefined): string {
  if (!t) return '';
  try {
    return new Date(t).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch { return t; }
}

function formatShortTime(t: string | undefined): string {
  if (!t) return '';
  try {
    return new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch { return t; }
}

function formatMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatDuration(start?: string, end?: string): string {
  if (!start || !end) return '';
  return formatMs(new Date(end).getTime() - new Date(start).getTime());
}

type SavedResult = Pick<SubGame, 'sgid' | 'status' | 'team1score' | 'team2score'>;

function GameCount({ id, game, number, onSaved }: {
  id: string; game: SubGame; number: number; onSaved: (result: SavedResult) => void;
}) {
  const { apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scores, setScores] = useState(['', '']);
  const counted = game.status === 'uncounted';
  const action = counted ? 'Count game' : 'Uncount game';
  const valid = !counted || (scores.every(s => /^\d{1,2}$/.test(s)) && Number(scores[0]) !== Number(scores[1]));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch<SavedResult>('/api/games/' + id + '/subgame/' + game.sgid + '/count', {
        method: 'PUT',
        body: JSON.stringify({
          counted,
          original: { team1: game.team1, team2: game.team2, s1: game.team1score, s2: game.team2score },
          ...(counted ? { team1score: Number(scores[0]), team2score: Number(scores[1]) } : {}),
        }),
      });
      onSaved(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh the event before retrying.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return (
    <div style={{ marginTop: 10, textAlign: 'right' }}>
      <button type="button" className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} onClick={() => {
        setScores([String(game.team1score ?? ''), String(game.team2score ?? '')]);
        setError('');
        setOpen(true);
      }}>{action}</button>
    </div>
  );
  return (
    <form onSubmit={save} style={{ marginTop: 12, padding: 14, background: 'var(--gray-100)', color: 'var(--charcoal)', display: 'grid', gap: 10 }}>
      <strong>{action} {number}?</strong>
      {counted && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        {[game.team1, game.team2].map((team, i) => (
          <label key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, overflowWrap: 'anywhere' }}>
            <span style={{ flex: 1 }}>{team.join(' & ')}</span>
            <input className="settings-input" inputMode="numeric" maxLength={2} disabled={busy} placeholder="Score"
              aria-label={'Team ' + (i + 1) + ' score'} value={scores[i]}
              onChange={e => setScores(scores.map((v, j) => i === j ? e.target.value : v))} />
          </label>
        ))}
      </div>}
      {!valid && <small>Enter two different whole scores from 0 to 99.</small>}
      <p style={{ fontSize: 14 }}>{counted ? 'Include this score in stats and BAR.' : 'Keep the score here but remove it from stats and BAR.'} No texts will be sent. Review any pending recap again.</p>
      {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="submit" className="btn btn-primary" disabled={!valid || busy}>{busy ? 'Saving…' : 'Confirm'}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function MissedGame({id,players,games,onSaved}:{id:string;players:Player[];games:SubGame[];onSaved:()=>void}){
  const {apiFetch}=useAuth()
  const [open,setOpen]=useState(false)
  const [extra,setExtra]=useState<string[]>([])
  const [seats,setSeats]=useState(['','','',''])
  const [scores,setScores]=useState(['',''])
  const [size,setSize]=useState(2)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const roster=[...new Set([...players.map(p=>p.username??p.Username??''),...games.flatMap(g=>[...g.team1,...g.team2])].filter(Boolean))].sort()
  const names=[...roster,...extra.filter(n=>!roster.includes(n))]
  function begin(){
    setSeats(['','','','']);setScores(['','']);setSize(2);setError('');setOpen(true)
    apiFetch<{username:string}[]>('/api/admin/players').then(rows=>setExtra(rows.map(r=>r.username).sort()))
      .catch(()=>setError('Only event players are available. Reopen to retry loading other players.'))
  }
  if(!open)return <button type="button" className="btn btn-primary" onClick={begin}>+ Add missed game</button>
  const team1=seats.slice(0,size),team2=seats.slice(2,2+size)
  const [a,b]=scores.map(Number)
  const valid=[...team1,...team2].every(Boolean)&&new Set([...team1,...team2]).size===2*size&&scores.every(s=>/^\d{1,2}$/.test(s))&&a!==b
  async function save(e:FormEvent){
    e.preventDefault()
    if(!valid||busy)return
    setBusy(true);setError('')
    try{
      const fresh=await apiFetch<SubGame[]>('/api/games/'+id+'/subgames')
      if(fresh.filter(wasPlayed).length!==games.length){setError('The scorebook changed. Refresh and check the games before adding another.');return}
      await apiFetch('/api/games/'+id+'/subgame',{method:'POST',body:JSON.stringify({team1,team2,team1score:a,team2score:b})})
      setOpen(false);onSaved()
    }catch(err){setError(err instanceof Error?err.message:'Check the scorebook before retrying.')}
    finally{setBusy(false)}
  }
  return <form className="card" style={{padding:16,display:'grid',gap:12}} onSubmit={save}>
    <h2 style={{fontSize:21}}>Add missed game</h2>
    <p>Appends game {games.length+1} to this event. The session stays closed. Scores and BAR update. No texts are sent. Review the recap again if it was already prepared.</p>
    <select className="settings-input" aria-label="Game format" disabled={busy} value={size} onChange={e=>{setSize(Number(e.target.value));setSeats(['','','',''])}}>
      <option value="2">Doubles</option><option value="1">Singles</option>
    </select>
    {[0,1].map(t=><div key={t}>
      <b>Team {t+1}{t===0?' · Served first':''}</b>
      <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 76px',gap:10,alignItems:'center',marginTop:6}}>
        <div style={{display:'grid',gap:6}}>
          {Array.from({length:size},(_,i)=>{const slot=t*2+i;return <select className="settings-input" key={slot} disabled={busy} style={{width:'100%',minWidth:0,minHeight:44}} aria-label={'Team '+(t+1)+' player '+(i+1)} value={seats[slot]} onChange={e=>setSeats(seats.map((v,j)=>j===slot?e.target.value:v))}>
            <option value="">Choose player</option>
            {names.map(n=><option key={n} disabled={seats.includes(n)&&seats[slot]!==n} value={n}>{n}</option>)}
          </select>})}
        </div>
        <input className="settings-input" aria-label={'Team '+(t+1)+' score'} placeholder="Score" inputMode="numeric" maxLength={2} disabled={busy} style={{width:'100%',minHeight:46,textAlign:'center'}} value={scores[t]} onChange={e=>setScores(scores.map((v,j)=>t===j?e.target.value:v))}/>
      </div>
    </div>)}
    {scores.every(Boolean)&&(!scores.every(s=>/^\d{1,2}$/.test(s))||a===b)&&<small>Use whole numbers from 0 to 99. Scores cannot tie.</small>}
    {error&&<p role="alert">{error}</p>}
    <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
      <button type="submit" disabled={!valid||busy} className="btn btn-primary">{busy?'Saving…':'Save game'}</button>
      <button type="button" disabled={busy} className="btn btn-secondary" onClick={()=>setOpen(false)}>Cancel</button>
    </div>
  </form>
}

type VisionStatus={cameras?:{device:string,name:string,state:string,online:boolean,primary:boolean,label:string}[],paired:boolean,online:boolean,state:string,label:string,detail:string,sgid:number|null,videoStart:number|null,clips:{clip:string,sgid:number,status:string}[]};
const cameraSite='https://barn-court-cam.feynylon16.chatgpt.site';
function VisionPanel({id,compact=false,apiFetch}:{id:string;compact?:boolean;apiFetch:<T=unknown>(path:string,options?:RequestInit)=>Promise<T>}){
  const [status,setStatus]=useState<VisionStatus|null>(null),[link,setLink]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false);
  useEffect(()=>{
    let live=true,working=false;
    async function refresh(){if(working)return;working=true;try{const r=await apiFetch<VisionStatus>('/api/games/'+id+'/vision/status');if(live)setStatus(r)}catch{if(live)setStatus(null)}finally{working=false}}
    void refresh();const t=setInterval(refresh,2500);return()=>{live=false;clearInterval(t)};
  },[id,apiFetch]);
  useEffect(()=>{try{setLink(sessionStorage.getItem("barn-vision-pair:"+id)||"")}catch{setLink("")}setCopied(false)},[id]);
  async function pair(){
    if(busy)return;
    if(status?.paired&&!window.confirm('Reset camera pairing for this event? All existing cameras must open the new link. To add another camera, use the same link instead.'))return;
    setBusy(true);setError('');setCopied(false);
    try{
      const r=await apiFetch<{token:string}>('/api/games/'+id+'/vision/pair',{method:'POST'});
      const next=cameraSite+'/?role=live&event='+encodeURIComponent(id)+'#pair='+encodeURIComponent(r.token);setLink(next);try{sessionStorage.setItem('barn-vision-pair:'+id,next)}catch{}
    }catch(e){setError(e instanceof Error?e.message:'Could not pair camera.')}finally{setBusy(false)}
  }
  const label=!status?'Camera status unavailable':!status.paired?'Camera not paired':!status.online?'Camera disconnected':
    status.state==='recording'?'● Recording':status.state==='saving'?'Saving recording':status.state==='ready'?'Camera ready':
    status.state==='error'?'Camera needs attention':'Camera waiting';
  const verified=status?.clips.filter(c=>c.status==='verified').length??0;
  const cameras=status?.cameras??[], connected=cameras.filter(c=>c.online).length;
  const liveView=cameraSite+'/?role=monitor';
  if(compact)return <div role="status" style={{fontSize:15,color:status?.online&&['ready','recording'].includes(status.state)?'#bef36d':'#ffda90'}}><b>BARn Vision · {label}</b>{cameras.length?' · '+connected+'/'+cameras.length+' cameras online':''} <a href={liveView} target="_blank" rel="noopener noreferrer" style={{color:'inherit',textDecoration:'underline'}}>Live view</a></div>;
  return <section className="card" style={{padding:14,margin:'12px 0',display:'grid',gap:9}}>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between'}}><strong>BARn Vision · {label}</strong><small>{cameras.length?connected+'/'+cameras.length+' cameras online · ':''}{verified} uploaded</small></div>
    <small>{status?.detail||'Pair the recording phones once for this event. Confirm starting positions to start recording; saving the final score stops all cameras. Scores work even if cameras are offline.'}</small>
    {cameras.length>0&&<div style={{display:'grid',gap:6}}>{cameras.map(c=><div key={c.device} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,borderTop:'1px solid var(--border)',paddingTop:6}}><b>{c.name}{c.primary?' (main clock)':''}</b><small>{c.online?c.state==='recording'?'● Recording':c.state==='saving'?'Saving':c.state==='ready'?'Ready':c.state:'Offline'}</small></div>)}</div>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><a className="btn btn-primary" href={liveView} target="_blank" rel="noopener noreferrer">Watch live</a>
      <a className="btn btn-secondary" href={cameraSite+'/?role=clips'} target="_blank" rel="noopener noreferrer">Saved videos</a>
      <button className="btn btn-secondary" disabled={!status||busy||cameras.some(c=>c.online&&(c.state==='recording'||c.state==='saving'))} onClick={()=>void pair()}>{busy?'Preparing…':status?.paired?'Reset pairing':'Pair cameras'}</button></div>
    {link?<div style={{display:'grid',gap:8}}><small>Use this same private link on each recording phone (up to six). Give each camera a distinct name, sign in if required, and enable it. Link expires in 24 hours.</small><a className="btn btn-secondary" href={link} target="_blank" rel="noopener noreferrer">Open recording camera</a><button className="btn btn-secondary" onClick={()=>void navigator.clipboard.writeText(link).then(()=>setCopied(true)).catch(()=>setError('Copy the camera link manually.'))}>{copied?'Copied':'Copy link for another camera'}</button></div>:status?.paired?<small>To add another phone, use the pairing link from an already connected camera. Reset pairing only when no camera is recording or saving.</small>:null}
    {error&&<p role="alert" style={{color:'var(--danger)'}}>{error}</p>}
  </section>;
}

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const { username, isAdmin, apiFetch } = useAuth();
  const navigate = useNavigate();
  const route = useLocation();
  const { show, Notification } = useNotification();

  const [event, setEvent] = useState<Game | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [subGames, setSubGames] = useState<SubGame[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [showTeamPicker, setShowTeamPicker] = useState(false);
  const [scoringSubGame, setScoringSubGame] = useState<SubGame | null>(null);
  const [chatMsg, setChatMsg] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [allUsers, setAllUsers] = useState<string[]>([]);
  const [addName, setAddName] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  // Let an accepted back-out take effect immediately, even if a slow poll
  // sent before it returns an out-of-date court. Keep the DJI bridge mounted.
  const courtRevision = useRef(0);
  const onBackedOut = (sgid:number) => {
    courtRevision.current++;
    setScoringSubGame(null);
    setShowTeamPicker(false);
    setSubGames(prev => prev.filter(g => g.sgid !== sgid));
  };

  const load = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [eventsData, playersData, subGamesData, chatData] = await Promise.all([
        apiFetch<Game[]>(`/api/games?username=${username}`),
        apiFetch<Player[]>(`/api/games/${id}/players`),
        apiFetch<SubGame[]>(`/api/games/${id}/subgames`),
        apiFetch<ChatMessage[]>(`/api/games/${id}/chat`),
      ]);
      setEvent(eventsData.find(g => String(g.gid ?? g.GID) === String(id)) ?? null);
      setPlayers(playersData);
      setSubGames(subGamesData);
      setChat(chatData);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Load failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  // Until the event is over, quietly re-check it so a court-side screen follows what the admin does on a phone:
  // the session starting, a game starting (switch to the timer) and the score being saved (switch back).
  // State is replaced only when it changed, so nothing flashes and an open score form is never reset.
  const liveStatus = event?.status ?? event?.Status;
  useEffect(() => {
    if (!liveStatus || liveStatus === 'completed') return;
    const same = <T,>(prev: T, next: T) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    const t = setInterval(async () => {
      const rev = courtRevision.current;
      try {
        const [events, fresh, roster] = await Promise.all([
          apiFetch<Game[]>(`/api/games?username=${username}`),
          apiFetch<SubGame[]>(`/api/games/${id}/subgames`),
          apiFetch<Player[]>(`/api/games/${id}/players`),
        ]);
        if (rev !== courtRevision.current) return;
        const ev = events.find(g => String(g.gid ?? g.GID) === String(id));
        if (ev) setEvent(prev => same(prev, ev));
        setSubGames(prev => same(prev, fresh));
        setPlayers(prev => same(prev, roster));
      } catch { /* offline for a moment: next tick */ }
    }, 4000);
    return () => clearInterval(t);
  }, [id, liveStatus]);

  const handleJoin = async () => {
    try { await apiFetch(`/api/games/${id}/join`, { method: 'POST', body: JSON.stringify({ username }) }); show('Joined!', 'success'); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleLeave = async () => {
    try { await apiFetch(`/api/games/${id}/leave`, { method: 'POST', body: JSON.stringify({ username }) }); show('Left event', 'default'); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleStartSession = async () => {
    try { await apiFetch(`/api/games/${id}/start`, { method: 'POST' }); show('Session started!', 'success'); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleEndSession = async () => {
    if (!confirmEnd) { setConfirmEnd(true); return; } // window.confirm is blocked in some webviews/PWAs
    setConfirmEnd(false);
    try { const result = await apiFetch<{ recapQueued:boolean }>(`/api/games/${id}/end`, { method: 'POST' }); show(result.recapQueued ? 'Session ended. Recap queued for subscribed players.' : 'Session ended!', 'success'); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  // Host/admin roster changes work before and during the session and never text anyone.
  const loadUsers = async () => {
    try { setAllUsers((await apiFetch<{ username?: string; Username?: string }[]>('/api/games/users')).map(u => u.username ?? u.Username ?? '').filter(Boolean).sort((a, b) => a.localeCompare(b))); }
    catch { /* the list just stays empty */ }
  };

  const handleAddPlayer = async () => {
    if (!addName) return;
    try { await apiFetch(`/api/games/${id}/addplayer`, { method: 'POST', body: JSON.stringify({ player: addName }) }); show(`Added ${addName}`, 'success'); setAddName(''); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleRemovePlayer = async (name: string) => {
    if (confirmRemove !== name) { setConfirmRemove(name); return; } // tap twice; window.confirm is blocked in some webviews/PWAs
    setConfirmRemove(null);
    try { await apiFetch(`/api/games/${id}/removeplayer`, { method: 'POST', body: JSON.stringify({ player: name }) }); show(`Removed ${name}`, 'default'); load(); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this event?')) return;
    try { await apiFetch(`/api/games/${id}/delete`, { method: 'POST', body: JSON.stringify({ username }) }); navigate('/events'); }
    catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatMsg.trim()) return;
    try {
      await apiFetch(`/api/games/${id}/chat`, { method: 'POST', body: JSON.stringify({ username, content: chatMsg }) });
      setChatMsg(''); load();
    } catch (err) { show(err instanceof Error ? err.message : 'Error', 'error'); }
  };

  if (loading) return <div style={{ textAlign: 'center', padding: 60, color: 'var(--gray-500)' }}>Loading...</div>;

  if (!event) return (
    <div>
      <button onClick={() => navigate('/events')} className="btn btn-secondary btn-sm" style={{ marginBottom: 20 }}>← Back</button>
      <div className="empty-state"><div className="empty-title">Event not found</div></div>
    </div>
  );

  const status = event.status ?? event.Status ?? 'scheduled';
  const isScheduled = status === 'scheduled';
  const isInProgress = status === 'in_progress';
  const isCompleted = status === 'completed';
  const isCreator = (event.createdby ?? event.CreatedBy ?? '').toLowerCase() === (username ?? '').toLowerCase();
  const canRun = isCreator || isAdmin; // start/end the session and its games (the server checks the same)
  const isJoined = players.some(p => (p.username ?? p.Username ?? '').toLowerCase() === (username ?? '').toLowerCase());
  const location = event.location ?? event.Location ?? '';
  const gameTime = event.gametime ?? event.GameTime ?? '';
  const sessionStartedAt = event.startedat ?? event.StartedAt;
  const hostName = event.createdby ?? event.CreatedBy;

  const activeSubGame = subGames.find(sg => sg.status === 'in_progress');
  const played = subGames.filter(wasPlayed);
  const completedSubGames = subGames.filter(sg => sg.status === 'completed');
  const timedGames = played.filter(g=>g.startedat && g.endedat);
  const avgGameMs = timedGames.length > 0
    ? timedGames.reduce((sum, sg) => {
        if (!sg.startedat || !sg.endedat) return sum;
        return sum + (new Date(sg.endedat).getTime() - new Date(sg.startedat).getTime());
      }, 0) / timedGames.length
    : null;

  if(new URLSearchParams(route.search).get('remote')==='1'){
    const manage=canRun&&!isCompleted;
    return <>
      <CourtRemote onBackedOut={manage&&isInProgress?onBackedOut:undefined} key={id} id={id!} games={subGames} user={username || ''} request={apiFetch} exit={()=>navigate(route.pathname,{replace:true})}
        setup={manage?<VisionPanel id={id!} apiFetch={apiFetch}/>:undefined}
        chooseTeams={manage&&isInProgress&&!activeSubGame&&players.length>=2?()=>setShowTeamPicker(true):undefined}
        endGame={isAdmin&&activeSubGame?()=>setScoringSubGame(activeSubGame):undefined}/>
      {manage&&isInProgress&&!activeSubGame&&showTeamPicker&&<TeamPickerModal players={players} eventId={id!} apiFetch={apiFetch}
        onClose={()=>setShowTeamPicker(false)} onStarted={()=>{setShowTeamPicker(false);void load()}}/>}
      {isAdmin&&activeSubGame&&scoringSubGame?.sgid===activeSubGame.sgid&&<ScoreEntryModal key={activeSubGame.sgid}
        subGame={scoringSubGame} apiFetch={apiFetch} onClose={()=>setScoringSubGame(null)} onEnded={()=>void load()}/>}
    </>;
  }
  const remoteLink = <Link className="btn btn-secondary" to="?remote=1">Court Remote</Link>;

  const rosterControls = <>
      {/* Roster and add player controls */}
      <div style={{ marginBottom: 20 }}>
        {players.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--gray-500)' }}>No players yet</div>
        ) : (
          <div className={isCompleted?"gd-roster-history":"gd-roster-grid"}>
            {players.map((p, idx) => {
              const name = p.username ?? p.Username ?? '';
              const playerWins = completedSubGames.filter(sg => Number(sg.team1score) > Number(sg.team2score) ? sg.team1.includes(name) : sg.team2.includes(name)).length;
              const playerGames = completedSubGames.filter(sg => sg.team1.includes(name) || sg.team2.includes(name)).length;
              const isMe = name.toLowerCase() === (username ?? '').toLowerCase();
              const isHost = name.toLowerCase() === (hostName ?? '').toLowerCase();
              return (
                <div key={idx} className={isCompleted?"gd-roster-old":"gd-player"}>
                  <div style={{
                    width: 44, height: 44, borderRadius: '50%', margin: '0 auto', position: 'relative',
                    background: 'var(--green-light)', color: 'var(--green-dark)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14,
                    boxShadow: isMe ? '0 0 0 2px var(--green)' : 'none',
                  }}>
                    {name[0]?.toUpperCase()}
                    {isHost && <div style={{ position: 'absolute', top: -2, right: -2, width: 13, height: 13, borderRadius: '50%', background: 'var(--yellow)', border: '2px solid var(--gray-100)' }} />}
                  </div>
                  <div className="gd-player-name">{name}</div>
                  {canRun && !isCompleted && (
                    <button onClick={() => handleRemovePlayer(name)} aria-label={`Remove ${name} from this event`}
                      className="gd-remove">
                      {confirmRemove === name ? 'Tap again' : 'Remove'}
                    </button>
                  )}
                  {playerGames > 0 ? (
                    <div style={{ fontSize: 10, color: 'var(--gray-500)' }}>{playerWins}W {playerGames - playerWins}L</div>
                  ) : (
                    <div style={{ fontSize: 10, color: 'var(--gray-300)' }}>&mdash;</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {canRun && !isCompleted && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
          <select aria-label="Add a player" value={addName} onChange={e => setAddName(e.target.value)} onFocus={loadUsers}
            style={{ flex: '1 1 180px', minHeight: 44, padding: '0 10px', borderRadius: 'var(--radius-sm)', border: '1.5px solid var(--gray-300)' }}>
            <option value="">Add a player…</option>
            {allUsers.filter(u => !players.some(p => (p.username ?? p.Username ?? '').toLowerCase() === u.toLowerCase())).map(u => <option key={u} value={u}>{u}</option>)}
          </select>
          <button className="btn btn-primary btn-sm" style={{ minHeight: 44 }} disabled={!addName} onClick={handleAddPlayer}>Add</button>
        </div>
      )}

    </>;

  // Fullscreen live-game view takes over completely while a game is running —
  if (activeSubGame) {
    return (
      <>
        <div style={{position:"fixed",top:12,left:12,zIndex:1001}}>{remoteLink}</div>
        <LiveGameTimer onBackedOut={canRun&&isInProgress?onBackedOut:undefined} canPosition={canRun} players={players} games={subGames} subGame={activeSubGame} eventId={id!} apiFetch={apiFetch} onEndGame={isAdmin ? () => setScoringSubGame(activeSubGame) : undefined} isAdmin={isAdmin} vision={canRun?<VisionPanel id={id!} compact apiFetch={apiFetch}/>:undefined} />
        {scoringSubGame?.sgid === activeSubGame.sgid && (
          <ScoreEntryModal key={activeSubGame.sgid}
            subGame={scoringSubGame}
            onClose={() => setScoringSubGame(null)}
            onEnded={uncounted => { show(uncounted ? 'Game ended. Not counted in stats.' : 'Game recorded!', 'success'); load(); }}
            apiFetch={apiFetch}
          />
        )}
      </>
    );
  }

  return (
    <div className={isCompleted?"fade-in":"fade-in gd-page"}>
      {Notification}

      <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16, flexWrap:'wrap', gap:8}}>
      <button onClick={() => navigate('/events')} style={{ fontSize: 13, color: 'var(--gray-500)', display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', cursor: 'pointer' }}>
        <ArrowLeft size={14} /> Back to Events
      </button>

      {remoteLink}
      </div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="page-title">{location}</div>
          <div style={{ fontSize: 14, color: 'var(--gray-500)', marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}><Clock size={14} /> {formatTime(gameTime)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
          {isInProgress && <SessionTimer startedAt={sessionStartedAt} />}
          <span className={`badge ${isCompleted ? 'badge-gray' : 'badge-green'}`}>{isInProgress ? 'Live' : status}</span>

          {isScheduled && !isJoined && <button className="btn btn-primary btn-sm" onClick={handleJoin}>Join</button>}
          {isScheduled && isJoined && !isCreator && <button className="btn btn-danger btn-sm" onClick={handleLeave}>Leave</button>}

          {isScheduled && isCreator && <button className="btn btn-danger btn-sm" onClick={handleDelete} aria-label="Delete event"><Trash2 size={14} /></button>}
        </div>
      </div>

      {isInProgress && new Set(players.map(p=>p.username??p.Username).filter(Boolean)).size>=4 &&
        <ProjectedLineup id={id!} players={players} games={played} live={isInProgress} canRun={canRun} reload={load}/>}

      {isInProgress && new Set(players.map(p=>p.username??p.Username).filter(Boolean)).size<4 && <div className="card gd-start-day"><h2>Session is live</h2><p>Four players are needed for suggested doubles. Add players or start a custom game.</p></div>}
      {isScheduled ? (
        <section className="card gd-start-day">
          <div className="gd-eyebrow">Before you play</div>
          <h1>Who's playing today?</h1>
          <p className="gd-muted">{players.length} registered · Add or remove players before starting.</p>
          {rosterControls}
          {canRun && <button className="btn gd-primary" onClick={handleStartSession} disabled={players.length < 2}><Play size={22}/> Start session</button>}
        </section>
      ) : isInProgress ? (
        <div className="gd-utilities">
          <details className="gd-disclosure"><summary><Users size={18}/> Manage players · {players.length}</summary>{rosterControls}</details>
          {canRun && <button className="btn btn-secondary gd-utility" aria-haspopup="dialog" onClick={() => setShowTeamPicker(true)} disabled={players.length < 2}><Users size={18}/> Start custom game</button>}
          {canRun && <button className="btn btn-secondary gd-utility gd-end" onClick={handleEndSession}><Square size={16}/> {confirmEnd ? 'Tap again to end session' : 'End session'}</button>}
        </div>
      ) : rosterControls}

      {isScheduled && new Set(players.map(p=>p.username??p.Username).filter(Boolean)).size>=4 &&
        <details className="gd-disclosure"><summary>Preview projected lineup</summary><ProjectedLineup id={id!} players={players} games={played} live={false} canRun={canRun} reload={load}/></details>}
      {canRun&&!isCompleted&&<details className="gd-disclosure gd-camera"><summary>Camera setup · optional</summary><VisionPanel id={id!} apiFetch={apiFetch}/></details>}

      {/* Stats bar */}
      {(isInProgress || isCompleted) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12, marginBottom: 20 }}>
          <div className="stat-card">
            <div className="stat-label">Games Counted</div>
            <div className="stat-value">{completedSubGames.length}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Players</div>
            <div className="stat-value">{players.length}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Session Length</div>
            {isInProgress ? (
              <SessionTimer startedAt={sessionStartedAt} style={{ fontSize: 24, fontWeight: 800 }} />
            ) : (
              <div className="stat-value">
                {formatMs(new Date(event.endedat ?? event.EndedAt ?? '').getTime() - new Date(sessionStartedAt ?? '').getTime())}
              </div>
            )}
          </div>
          <div className="stat-card">
            <div className="stat-label">Avg Time · All Games</div>
            <div className="stat-value">{avgGameMs !== null ? formatMs(avgGameMs) : '—'}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Status</div>
            <div className="stat-value" style={{ fontSize: 18, marginTop: 6, display: 'flex', alignItems: 'center', gap: 7, fontFamily: 'var(--font-body)', fontWeight: 600 }}>
              {isCompleted
                ? <><CheckCircle2 size={16} color="var(--green)" /> Done</>
                : <><span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--yellow)', display: 'inline-block' }} /> Live</>}
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

        {isCompleted && isAdmin && <MissedGame key={id} id={id!} players={players} games={played} onSaved={()=>{show('Game added to this event.', 'success');load()}}/>}
        {/* Completed games list */}
        {played.length > 0 && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 22 }}>
                Games ({played.length})
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Link to={`/history/${id}`} className="btn btn-secondary btn-sm">Results table</Link>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {played.map((sg, idx) => {
                const p = sg.opening;
                const controls = <>
                  {p && <details style={{marginTop:8,fontSize:14,color:sg.status==='uncounted'?'inherit':'white'}}>
                    <summary style={{cursor:'pointer'}}>Starting positions · Camera view</summary>
                    <p>Left to right · {p.nearTeam===1?'Near':'Far'} team served first</p>
                    <p>Far · {p.far.map(n=>n||'—').join(' / ')}</p>
                    <p>Near · {p.near.map(n=>n||'—').join(' / ')}</p>
                  </details>}
                  {isCompleted && isAdmin && (
                  <GameCount key={sg.status} id={id!} game={sg} number={idx + 1} onSaved={result => {
                    const { sgid, status, team1score, team2score } = result;
                    setSubGames(prev => prev.map(g => g.sgid === sgid ? { ...g, status, team1score, team2score } : g));
                    show('Game ' + (idx + 1) + (status === 'completed' ? ' counted.' : ' no longer counts.'), 'success');
                  }} />
                  )}
                </>;
                if (sg.status === 'uncounted') return (
                  <div key={sg.sgid} className="card" style={{ padding: 16 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong>Game {idx + 1}</strong>
                      <span className="badge badge-gray">Not counted</span>
                      <small>{formatDuration(sg.startedat, sg.endedat)}</small>
                    </div>
                    <div style={{ marginTop: 6 }}>{sg.team1.join(' & ')} <strong>
                      {sg.team1score == null ? 'vs' : sg.team1score + ' – ' + sg.team2score}
                    </strong> {sg.team2.join(' & ')}</div>
                    {controls}
                  </div>
                );
                const t1wins = Number(sg.team1score) > Number(sg.team2score);
                return (
                  <div key={sg.sgid} className="score-panel">
                    <div className="score-panel-label" style={{ fontSize: 15, marginBottom: 6, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>GAME {idx + 1}</span>
                      {sg.startedat ? <>
                      <span style={{ color: 'var(--gray-500)' }}>·</span>
                      <span style={{ color: 'var(--green)' }}>{formatShortTime(sg.startedat)}</span>
                      <span style={{ color: 'var(--gray-500)' }}>–</span>
                      <span style={{ color: 'var(--yellow-dark)' }}>{formatShortTime(sg.endedat)}</span>
                      <span style={{ color: 'var(--gray-500)' }}>·</span>
                      <span style={{ color: 'var(--white)', fontWeight: 700 }}>{formatDuration(sg.startedat, sg.endedat)}</span>
                      </> : <span>Untimed</span>}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 10, alignItems: 'center' }}>
                      <div>
                        <div className="score-panel-name" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {t1wins && <Trophy size={12} color="var(--yellow)" />} {sg.team1?.join(', ') || '—'}
                        </div>
                      </div>
                      <div className="score-panel-value" style={{ fontSize: 44, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ color: t1wins ? 'var(--yellow)' : 'var(--white)' }}>{sg.team1score}</span>
                        <span style={{ fontSize: 24, color: 'rgba(255,255,255,0.3)' }}>&ndash;</span>
                        <span style={{ color: !t1wins ? 'var(--yellow)' : 'var(--white)' }}>{sg.team2score}</span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="score-panel-name" style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
                          {sg.team2?.join(', ') || '—'} {!t1wins && <Trophy size={12} color="var(--yellow)" />}
                        </div>
                      </div>
                    </div>
                    {controls}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Chat (collapsible) */}
        <div>
          <button onClick={() => setChatOpen(!chatOpen)} style={{
            width: '100%', background: 'var(--white)', border: '1.5px solid var(--line)', borderRadius: chatOpen ? '10px 10px 0 0' : 'var(--radius-lg)',
            padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            cursor: 'pointer', fontSize: 14, fontWeight: 600, color: 'var(--charcoal)',
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <MessageSquare size={16} /> Event chat {chat.length > 0 && <span style={{ color: 'var(--gray-500)', fontWeight: 400 }}>({chat.length})</span>}
            </span>
            {chatOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
          {chatOpen && (
            <div style={{ background: 'var(--white)', border: '1.5px solid var(--line)', borderTop: 'none', borderRadius: '0 0 10px 10px', padding: '16px 18px' }}>
              <div style={{ maxHeight: 200, overflowY: 'auto', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {chat.length === 0 && <div style={{ color: 'var(--gray-500)', fontSize: 13 }}>No messages yet</div>}
                {chat.map((msg, i) => {
                  const msgName = msg.username ?? msg.Username ?? '';
                  const isMe = msgName === username;
                  return (
                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexDirection: isMe ? 'row-reverse' : 'row' }}>
                      <div className="avatar" style={{ width: 26, height: 26, fontSize: 10, flexShrink: 0 }}>{msgName[0]?.toUpperCase()}</div>
                      <div style={{ background: isMe ? 'var(--green-light)' : 'var(--gray-100)', borderRadius: 'var(--radius-md)', padding: '7px 11px', maxWidth: '70%' }}>
                        {!isMe && <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--green-dark)', marginBottom: 2 }}>{msgName}</div>}
                        <div style={{ fontSize: 13 }}>{msg.content ?? msg.Content}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <form onSubmit={handleSendChat} style={{ display: 'flex', gap: 8 }}>
                <input
                  value={chatMsg}
                  onChange={e => setChatMsg(e.target.value)}
                  placeholder="Say something..."
                  style={{
                    flex: 1, border: '1.5px solid var(--gray-300)', borderRadius: 99, padding: '9px 16px',
                    fontSize: 14, fontFamily: 'var(--font-body)', color: 'var(--charcoal)', outline: 'none',
                    background: 'var(--gray-100)', transition: 'border-color 0.15s ease',
                  }}
                  onFocus={e => { e.currentTarget.style.borderColor = 'var(--green)'; }}
                  onBlur={e => { e.currentTarget.style.borderColor = 'var(--gray-300)'; }}
                />
                <button type="submit" className="btn btn-primary btn-sm btn-pill">Send</button>
              </form>
            </div>
          )}
        </div>
      </div>

      {showTeamPicker && (
        <TeamPickerModal
          players={players}
          onClose={() => setShowTeamPicker(false)}
          onStarted={() => { show('Game started!', 'success'); load(); }}
          apiFetch={apiFetch}
          eventId={id!}
        />
      )}
    </div>
  );
}