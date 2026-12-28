import { useMemo, useState, useEffect, useRef } from 'react';
import { project } from '../pages/rotation';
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
}

export default function LiveGameTimer({ players, games, subGame, eventId, apiFetch, onEndGame, isAdmin }: LiveGameTimerProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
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
    if (!subGame.startedat) return;
    const start = new Date(subGame.startedat).getTime();

    const tick = () => setElapsedMs(Date.now() - start);

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [subGame.startedat, subGame.sgid]);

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
    if (overThreshold && elapsedMs < thresholdMs + 5000) void playScream();
  }, [overThreshold]);

  const {data, error} = useApi<{games: Game[]}>('/api/games/analytics');
  const lineup = useMemo(() => {
    if (!players || !games) return null;
    const names = [...new Set(players.filter(p => !(p as Player & {away?: boolean}).away)
      .map(p => p.username ?? p.Username ?? '').filter(Boolean))].sort();
    const played = games.filter(wasPlayed);
    const rest = names.filter(n => !subGame.team1.includes(n) && !subGame.team2.includes(n));
    const next = data ? project(names, [...played, subGame], data.games, Number(eventId))[0] : null;
    return {rest, next, number: played.length + 1, count: names.length};
  }, [players, games, subGame, data, eventId]);

  return (
    <div id="liveCourt">
      <style>{`
        #liveCourt {position:fixed;inset:0;z-index:1000;background:var(--charcoal);color:white;overflow:auto;text-align:center}
        #liveCourt main {min-height:100%;display:flex;flex-direction:column;justify-content:center;gap:clamp(10px,2vh,24px);padding:64px 3vw 16px;margin:auto;max-width:1180px}
        #liveCourt .timer {font:800 clamp(64px,min(23vw,20vh),220px)/1 var(--font-display);font-variant-numeric:tabular-nums}
        #liveCourt .current {background:#153e33;border:2px solid #bef36d;border-radius:17px;padding:clamp(14px,2.5vh,34px) 2vw}
        #liveCourt h1 {display:inline-block;background:#bef36d;color:#102c22;font-size:clamp(16px,2.2vw,28px);padding:5px 16px;border-radius:6px;letter-spacing:.045em;line-height:1.35;text-transform:uppercase}
        #liveCourt .sides {display:grid;grid-template-columns:1fr 1fr;font-weight:700;font-size:clamp(24px,min(5.4vw,7.4vh),64px);line-height:1.08;margin:clamp(12px,2.3vh,28px) 0;overflow-wrap:anywhere}
        #liveCourt .sides>div {padding:2px 6px}
        #liveCourt .sides>div+div {border-left:1px solid #ffffff65}
        #liveCourt .sides small {display:block;text-transform:uppercase;letter-spacing:.07em;font-size:clamp(12px,1.8vw,21px);color:#bef36d;margin-bottom:9px}
        #liveCourt .sides>div+div small {color:#93e5ef}
        #liveCourt .bench {font-size:clamp(16px,2vw,25px);line-height:1.3;overflow-wrap:anywhere}
        #liveCourt .bench b {color:#c6dad3}
        #liveCourt .upcoming {border-top:1px solid #ffffff38;color:#bbc4ca;font-size:clamp(14px,1.85vw,22px);line-height:1.5;padding-top:clamp(8px,1.6vh,20px);overflow-wrap:anywhere}
        #liveCourt .upcoming h2 {font-size:.88em;letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px}
        #liveCourt .upcoming span {display:inline-block;max-width:100%;margin:0 .6em}
        #liveCourt .actions {display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap}
        #liveCourt .actions button {min-height:48px}
        #liveCourt .actions .btn-primary {color:#112d25;background:#bef36d}
        @media(max-height:560px){#liveCourt main{gap:6px}#liveCourt .current{padding:6px}#liveCourt .sides{margin:6px 0}#liveCourt .actions{position:sticky;bottom:0;background:var(--charcoal);padding:5px}}
      `}</style>
      <main>
      <div className="timer" role="timer" style={{color:overThreshold ? '#ff8d80' : 'white'}}>{formatElapsed(elapsedMs)}</div>
      <section className="current" aria-label="Current game">
        <h1>Playing now{lineup && ' · Game ' + lineup.number}</h1>
        <div className="sides">
          {[subGame.team1, subGame.team2].map((side,i) => <div key={i}>
            <small>{i ? 'Receiving first' : 'Serving first'}</small>
            {side.map(name => <div key={name}>{name}</div>)}
          </div>)}
        </div>
        {lineup && <div className="bench"><b>Resting now · </b>{lineup.rest.join(', ') || 'Nobody'}</div>}
      </section>
      <div className="actions">
      {isAdmin && (
        <button onClick={scream} className="btn btn-secondary btn-lg">
          Scream
        </button>
      )}

      {locked && (
        <button onClick={enableSound} className="btn btn-secondary" style={{ position: 'fixed', top: 12, right: 10, fontSize: 14, padding: 10 }}>
          Enable sound
        </button>
      )}

      {onEndGame ? (
        <button onClick={onEndGame} className="btn btn-primary btn-lg">
          End Game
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
      </main>
    </div>
  );
}
