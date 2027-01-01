import {getLocalDjiDevices} from '../DjiController';
import { CountdownOptions, prepareCountdown } from './ServeCountdown';
import { useMemo, useState, useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { project, rotationPlan } from '../pages/rotation';
import type { Game } from '../pages/analytics';
import { useApi } from '../hooks/useApi';
import { wasPlayed, type Player, type SubGame } from '../types';
import { playScream, unlockAudio, audioLocked } from './scream';


function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

interface LiveGameTimerProps {
  players?: Player[];
  games?: SubGame[];
  subGame: SubGame;
  eventId: string;
  apiFetch: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
  onEndGame?: () => void; // only site admins record scores; without it players see a waiting note
  isAdmin?: boolean;
  canPosition?: boolean;
  onBackedOut?: (sgid: number) => void;
  vision?: ReactNode;
}

type MapProps = Pick<LiveGameTimerProps,'subGame'|'eventId'|'apiFetch'|'canPosition'|'onBackedOut'> & {onConfirmed:(time:string)=>void,record?:boolean,onSaved?:(map:NonNullable<SubGame["opening"]>)=>void};
export function OpeningCourt({subGame:g,eventId,apiFetch,canPosition,onConfirmed,record,onSaved,onBackedOut}:MapProps) {
  type MapData = NonNullable<SubGame['opening']>;
  // The camera normally sits behind the serving team. A flip applies only to this game.
  const initial:MapData = {nearTeam:1,near:[g.team1[1]??null,g.team1[0]],far:[g.team2[0],g.team2[1]??null],version:0};
  const [local,setLocal] = useState<MapData>();
  const [draft,edit] = useState<MapData>();
  const [busy,setBusy] = useState(false);
  const [askBack,setAskBack] = useState(false);
  const [error,setError] = useState('');
  const saved = local && local.version>(g.opening?.version??0) ? local : g.opening;
  const stale = draft && saved && saved.version>draft.version;
  const map = !stale && draft || saved || initial;
  const editing = canPosition && (!saved || (!!draft && !stale));
  const canBackOut = !!onBackedOut && editing && !saved && g.status==='in_progress'
    && !g.startedat && !g.endedat && g.team1score==null && g.team2score==null;
  const asking = canBackOut && askBack;
  async function backOut() {
    if (!asking || busy) return;
    setBusy(true); setError('');
    try {
      const result = await apiFetch<{success:boolean,sgid:number}>(
        '/api/games/'+eventId+'/subgame/'+g.sgid+'/back-out', {method:'POST'});
      if (!result.success || result.sgid!==g.sgid) throw Error('Refresh to check this game.');
      onBackedOut?.(g.sgid);
    } catch(e) {
      setError(e instanceof Error ? e.message : 'Could not back out. Check the court.');
      setAskBack(false);
    } finally { setBusy(false); }
  }
  function change(next:MapData) { setError(''); edit(next); }
  async function confirm() {
    if (busy) return;
    const expected=new Set<string>(getLocalDjiDevices(eventId));
    const count = !saved && !g.startedat ? prepareCountdown(async()=>{
      if(eventId.startsWith('test-'))return true;
      const {cameras}=await apiFetch<{cameras:{device:string,online:boolean,state:string,sgid:number|null}[]}>(
        '/api/games/'+eventId+'/vision/status',{cache:'no-store',signal:AbortSignal.timeout(3500)});
      for(const c of cameras)if(c.online&&['ready','recording','error'].includes(c.state))expected.add(c.device);
      return [...expected].every(id=>cameras.some(c=>c.device===id&&c.online&&c.state==='recording'&&Number(c.sgid)===Number(g.sgid)));
    }) : undefined;
    setBusy(true);setError('');
    try {
      const result = await apiFetch<MapData>('/api/games/'+eventId+'/subgame/'+g.sgid+'/opening',{method:'PUT',body:JSON.stringify(map)});
      setLocal(result);edit(undefined);onSaved?.(result);if(!saved && result.confirmedAt){count?.();onConfirmed(result.confirmedAt);}
    } catch(e) { setError(e instanceof Error?e.message:'Could not save positions.'); }
    finally { setBusy(false); }
  }
  function end(key:'near'|'far') {
    const serving = (key==='near')===(map.nearTeam===1);
    return <div className={serving?'servers':'receivers'}>
      <b>{key==='near'?'Near':'Far'} · {serving?'Serving first':'Receiving first'}</b>
      <div className="boxes">{map[key].map((name,i)=>{
        const first = serving && !!name && (g.team1.length===1 || i===(key==='near'?1:0));
        return <button key={i} disabled={!editing||busy||asking} className={first?'first-server':undefined}
          aria-label={key+' '+(i?'right':'left')+' · '+(name||'Empty')+(first?' · First server':'')}
          onClick={()=>change({...map,[key]:[...map[key]].reverse()})}>
          {name||'—'}{first&&<span>First server</span>}
        </button>;
      })}</div>
    </div>;
  }
  return <div className="opening">
    <style>{`
        :is(#liveCourt,#court) .opening {margin:7px auto;max-width:780px;font-size:clamp(14px,1.7vw,19px);line-height:1.25}
        :is(#liveCourt,#court) .lines {border:2px solid white;background:#1d5443;border-radius:4px;overflow:hidden}
        :is(#liveCourt,#court) .opening b,:is(#liveCourt,#court) .opening .camera {display:block;letter-spacing:.06em;text-transform:uppercase;font-size:clamp(11px,1.55vw,17px);padding:5px}
        :is(#liveCourt,#court) .servers {color:#d4ff9b}
        :is(#liveCourt,#court) .receivers {color:#a9edff;background:#164957}
        :is(#liveCourt,#court) .boxes {display:grid;grid-template-columns:1fr 1fr}
        :is(#liveCourt,#court) .opening button {background:#ffffff18;color:white;font-weight:700;padding:7px 12px;min-height:44px;border-radius:6px;margin:5px 3px 0;font-size:inherit}
        :is(#liveCourt,#court) .boxes button {background:none;margin:0;font-size:clamp(23px,min(5.6vw,5.4vh),55px);line-height:1.05;padding:2px 5px 8px;overflow-wrap:anywhere;border-radius:0}
        :is(#liveCourt,#court) .boxes button+button {border-left:2px solid white}
        :is(#liveCourt,#court) .boxes button:disabled {cursor:default;opacity:1;color:white;-webkit-text-fill-color:white}
        :is(#liveCourt,#court) .boxes .first-server {background:#ffda681f;box-shadow:inset 0 0 0 3px #ffda68;padding:6px}
        :is(#liveCourt,#court) .first-server span {display:block;width:fit-content;margin:3px auto 0;padding:2px 9px;border-radius:12px;background:#ffda68;color:#14271d;-webkit-text-fill-color:#14271d;font:800 clamp(11px,1.3vw,16px)/1.15 var(--font-body);letter-spacing:.06em;text-transform:uppercase}
        :is(#liveCourt,#court) .boxes button:enabled:active {background:#ffffff30}
        :is(#liveCourt,#court) .opening .save {background:#bef36d;color:#112d25}
        :is(#liveCourt,#court) .net {background:#11282d;border-block:2px solid white;font:bold 11px/18px system-ui;letter-spacing:.25em;color:#dfebeb}
        :is(#liveCourt,#court) .opening p {color:#ffda90}
    `}</style>
    <div className="lines">{end('far')}<div className="net">NET</div>{end('near')}</div>
    <div className="camera">◀ Left　 ·　 Camera view　 ·　 Right ▶</div>
    {asking?<div role="group" aria-label="Back out of this game">
      <p>Back out of this game? The lineup stays in place. No score or rest is counted.</p>
      <button type="button" disabled={busy} onClick={()=>setAskBack(false)}>Keep setup</button>
      <button type="button" disabled={busy} onClick={backOut} style={{background:'#ffcf83',color:'#102426'}}>
        {busy?'Backing out…':'Yes, back out'}
      </button>
    </div>:editing?<div>
      {!saved&&<CountdownOptions disabled={busy}/>}
      <p>{saved?'Editing':'Suggested'} starting spots · Tap a box to swap spots.</p>
      <button disabled={busy} onClick={()=>change({...map,nearTeam:3-map.nearTeam,near:[...map.far].reverse(),far:[...map.near].reverse()})}>Flip camera</button>
      <button disabled={busy} className="save" onClick={confirm}>{busy?'Saving…':saved?'Save corrected positions':record?'Confirm positions & record':'Confirm positions & start'}</button>
      {canBackOut&&<div><button type="button" disabled={busy} onClick={()=>{setError('');setAskBack(true)}}>← Back out of game</button></div>}
      {saved&&<button disabled={busy} onClick={()=>{edit(undefined);setError('')}}>Cancel</button>}
    </div>:<div>
      <span role="status">{saved?'✓ Starting positions saved':'Suggested starting spots'}</span>
      {canPosition&&saved&&<button onClick={()=>change(saved)}>Edit positions</button>}
    </div>}
    {(stale||error)&&<p role="alert">{stale?'Updated on another device. Showing saved positions.':error}</p>}
  </div>;
}

export default function LiveGameTimer({ players, games, subGame, eventId, apiFetch, onEndGame, isAdmin, canPosition = isAdmin, onBackedOut, vision }: LiveGameTimerProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [courtDisplay,setCourtDisplay]=useState(true);
  const fullScreen=canPosition && courtDisplay;
  const [confirmed,setConfirmed]=useState<{sgid:number|string,time:string}|null>(null);
  const localStart=confirmed?.sgid===subGame.sgid?confirmed.time:null;
  const gameStart=subGame.opening?.confirmedAt?(subGame.startedat||subGame.opening.confirmedAt):localStart;
  const [locked, setLocked] = useState(audioLocked);
  const seen = useRef<number | null>(null); // last remote-scream count this screen has handled

  // Remote scream: every screen on this event polls the count and screams when it changes.
  // The first answer is only a baseline, so opening the page never screams.
  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const { count } = await apiFetch<{ count: number }>(`/api/games/${eventId}/scream`);
        if (stop) return;
        // Only a rise counts: after a server restart the count drops to 0, which just resets the baseline.
        if (seen.current !== null && count > seen.current) void playScream();
        seen.current = count;
      } catch { /* offline for a moment: try again next tick */ }
    };
    poll();
    const t = setInterval(poll, 2000);
    return () => { stop = true; clearInterval(t); };
  }, [eventId]);

  const scream = async () => {
    void playScream(); // the screen that was tapped plays it straight away
    try { seen.current = (await apiFetch<{ count: number }>(`/api/games/${eventId}/scream`, { method: 'POST' })).count; }
    catch { /* the other screens just miss this one */ }
  };

  const enableSound = () => { unlockAudio(); setTimeout(() => setLocked(audioLocked()), 300); };

  useEffect(() => {
    if (!gameStart) {setElapsedMs(0);return;}
    const start = new Date(gameStart).getTime();

    const tick = () => setElapsedMs(Math.max(0,Date.now() - start));

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [gameStart, subGame.sgid]);

  const thresholdMs = (subGame.durationminutes ?? 15) * 60 * 1000;
  const overThreshold = elapsedMs >= thresholdMs;

  useEffect(() => {
    window.addEventListener('pointerdown', enableSound, { once: true });
    return () => window.removeEventListener('pointerdown', enableSound);
  }, []);

  // Keep the screen awake while a game is running. Browsers drop the lock whenever the
  // tab is hidden, so request it again when the tab becomes visible. Unsupported browsers
  // and insecure (plain http, non-localhost) pages simply skip this.
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    const requestLock = async () => {
      if (lock && !lock.released) return;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        lock = sentinel;
      } catch {
        // Denied (e.g. battery saver) or not allowed here; the timer still works.
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') requestLock();
    };

    requestLock();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      lock?.release().catch(() => {});
    };
  }, []);

  // Scream once when the timer crosses the threshold (not on mid-game page loads past it).
  useEffect(() => {
    if (gameStart && overThreshold && elapsedMs < thresholdMs + 5000) void playScream();
  }, [overThreshold]);

  const {data, error} = useApi<{games: Game[]}>('/api/games/analytics?lineupFor='+encodeURIComponent(eventId.startsWith('test-')?'practice':eventId));
  const lineup = useMemo(() => {
    if (!players || !games) return null;
    const names = [...new Set(players.filter(p => !(p as Player & {away?: boolean}).away)
      .map(p => p.username ?? p.Username ?? '').filter(Boolean))].sort();
    const played = games.filter(wasPlayed);
    const rest = names.filter(n => !subGame.team1.includes(n) && !subGame.team2.includes(n));
    const next = data ? project(names, [...played, subGame], data.games, Number(eventId),6,rotationPlan(players))[0] : null;
    return {rest, next, number: played.length + 1, count: names.length};
  }, [players, games, subGame, data, eventId]);

  return (
    <div id="liveCourt" className={fullScreen?"court-fullscreen":"court-inline"}>
      <style>{`
        #liveCourt {background:var(--charcoal);color:white;overflow:auto;text-align:center}
        #liveCourt.court-fullscreen {position:fixed;inset:0;z-index:1000}
        #liveCourt.court-inline {position:relative;border-radius:12px}
        #liveCourt.court-inline main {min-height:auto;padding:16px 12px}
        #liveCourt main {min-height:100%;display:flex;flex-direction:column;justify-content:center;gap:clamp(6px,1vh,18px);padding:64px 3vw 8px;margin:auto;max-width:1180px}
        #liveCourt .timer {font:800 clamp(56px,min(20vw,13vh),180px)/1 var(--font-display);font-variant-numeric:tabular-nums}
        #liveCourt .current {background:#153e33;border:2px solid #bef36d;border-radius:17px;padding:clamp(8px,1.4vh,20px) 2vw}
        #liveCourt h1 {display:inline-block;background:#bef36d;color:#102c22;font-size:clamp(16px,2.2vw,28px);padding:5px 16px;border-radius:6px;letter-spacing:.045em;line-height:1.35;text-transform:uppercase}
        #liveCourt .bench {font-size:clamp(16px,2vw,25px);line-height:1.3;overflow-wrap:anywhere}
        #liveCourt .bench b {color:#c6dad3}
        #liveCourt .upcoming {border-top:1px solid #ffffff38;color:#bbc4ca;font-size:clamp(14px,1.85vw,22px);line-height:1.5;padding-top:clamp(8px,1.6vh,20px);overflow-wrap:anywhere}
        #liveCourt .upcoming h2 {font-size:.88em;letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px}
        #liveCourt .upcoming span {display:inline-block;max-width:100%;margin:0 .6em}
        #liveCourt .actions {display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap}
        #liveCourt .actions button {min-height:48px}
        #liveCourt .match-sides {display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:12px;margin:12px auto;max-width:860px}
        #liveCourt .match-side {border:1px solid #ffffff30;padding:12px 6px;border-radius:12px;display:flex;flex-direction:column;gap:5px;min-width:0;background:#214e3c}
        #liveCourt .match-side.receive {background:#204b59}
        #liveCourt .match-side small {color:#d4ff9b;font-weight:800;text-transform:uppercase;letter-spacing:.04em}
        #liveCourt .match-side.receive small {color:#bce9ff}
        #liveCourt .match-side strong {font-size:clamp(22px,4vw,44px);line-height:1.1;overflow-wrap:anywhere}
        #liveCourt .position-details summary {cursor:pointer;font-size:16px;min-height:44px;display:list-item;padding:11px}
        #liveCourt .position-details:not([open]) {margin:0}
        #liveCourt .actions .end-score {width:100%;min-height:clamp(56px,9vh,82px);font-size:clamp(19px,3vw,30px);font-weight:850;text-transform:uppercase;justify-content:center}
        #liveCourt .court-more {margin:0 auto;max-width:900px;width:100%}
        #liveCourt .court-more summary {cursor:pointer;padding:12px;min-height:44px;color:#d0d8d5}
        #liveCourt .upcoming {border:1px solid #ffffff38;border-radius:12px;padding:12px;background:#ffffff06}
        #liveCourt .timer {margin:10px 0}
        @media(max-width:560px){#liveCourt .match-sides {gap:5px}#liveCourt .match-side strong{font-size:clamp(19px,6vw,28px)}}

        #liveCourt .actions .btn-primary {color:#112d25;background:#bef36d}
        @media(max-height:560px){#liveCourt main{gap:6px}#liveCourt .current{padding:6px}#liveCourt .sides{margin:6px 0}#liveCourt .actions{position:sticky;bottom:0;background:var(--charcoal);padding:5px}}
      `}</style>
      <main>
      <details className="court-more"><summary>More controls &amp; navigation</summary><nav aria-label="Live game navigation" style={{display:'flex',flexWrap:'wrap',gap:8,justifyContent:'center',alignItems:'center'}}>
        <Link className="btn btn-secondary" to="/events">Events</Link>
        <Link className="btn btn-secondary" to="/history">Results</Link>
        <Link className="btn btn-secondary" to="/leaderboard">Leaderboard</Link>
        <Link className="btn btn-secondary" to="/player-analytics">BARnalytics</Link>
        <Link className="btn btn-secondary" to={'/barn-vision?event='+eventId}>BARn Vision</Link>
        {canPosition&&<button className="btn btn-secondary" onClick={()=>setCourtDisplay(v=>!v)}>{fullScreen?'Exit full screen':'Full court display'}</button>}
      </nav></details>
      <section className="current" aria-label="Current game">
        <h1>{gameStart?'Now playing':'Confirm positions'}{lineup && ' · Game ' + lineup.number}</h1>
        <div className="timer" role="timer" style={{color:overThreshold ? '#ff8d80' : 'white'}}>{formatElapsed(elapsedMs)}</div>
        {!gameStart&&<b style={{color:"#ffda90"}}>{vision?'Confirm positions once to start the clock and all ready cameras.':'Confirm starting positions to start the game clock'}</b>}
        {gameStart&&<div className="match-sides"><div className="match-side"><small>Serving side</small>{subGame.team1.map(n=><strong key={n}>{n}</strong>)}</div><b>VS</b><div className="match-side receive"><small>Receiving side</small>{subGame.team2.map(n=><strong key={n}>{n}</strong>)}</div></div>}
        <details className="position-details" open={!gameStart}><summary>{gameStart?'Starting positions · edit or review':'Court positions · tap to swap'}</summary><OpeningCourt onBackedOut={onBackedOut} record={!!vision} key={subGame.sgid} subGame={subGame} eventId={eventId} apiFetch={apiFetch} canPosition={canPosition} onConfirmed={time=>setConfirmed({sgid:subGame.sgid,time})}/></details>
        {lineup && <div className="bench"><b>Resting now · </b>{lineup.rest.join(', ') || 'Nobody'}</div>}
      </section>
      <div className="actions">

      {locked && (
        <button onClick={enableSound} className="btn btn-secondary" style={{ position: fullScreen?'fixed':'static', top: 12, right: 10, fontSize: 14, padding: 10 }}>
          Enable sound
        </button>
      )}

      {onEndGame ? (
        <button onClick={onEndGame} className="btn btn-primary btn-lg end-score">
          End game &amp; enter score
        </button>
      ) : (
        <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: 15 }}>An admin will record the final score.</div>
      )}
      </div>
      {lineup && <section className="upcoming" aria-label="Next matchup">
        <h2>On deck · Game {lineup.number + 1}</h2>
        {lineup.next ? <>
          <div>
            <span>Serve first · <b>{lineup.next.team1.join(' & ')}</b></span>
            <span>Receive first · <b>{lineup.next.team2.join(' & ')}</b></span>
          </div>
          <div>Resting next · {lineup.next.rest.join(', ') || 'Nobody'}</div>
        </> : lineup.count < 4 ? 'Need four players for doubles' : error ? 'Projection unavailable' : 'Checking lineup…'}
      </section>}
      {vision}
      {isAdmin&&<div><button onClick={scream} className="btn btn-secondary">Scream</button></div>}
      </main>
    </div>
  );
}
