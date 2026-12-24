import { useMemo, useState, useEffect, useRef } from 'react';
import { project } from '../pages/rotation';
import type { Game } from '../pages/analytics';
import { useApi } from '../hooks/useApi';
import type { Player, SubGame } from '../types';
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
    const played = games.filter(g => g.status === 'completed');
    const rest = names.filter(n => !subGame.team1.includes(n) && !subGame.team2.includes(n));
    const next = data ? project(names, [...played, subGame], data.games, Number(eventId))[0] : null;
    return {rest, next, number: played.length + 1, count: names.length};
  }, [players, games, subGame, data, eventId]);

  function sides(match: Pick<SubGame, 'team1' | 'team2'>) {
    return <div className="sides">
      <div><small>Serving first</small>{match.team1.join(' & ')}</div>
      <div><small>Receiving first</small>{match.team2.join(' & ')}</div>
    </div>;
  }

  return (
    <div id="liveCourt">
      <style>{`
        #liveCourt {position:fixed;inset:0;z-index:1000;background:var(--charcoal);color:white;overflow:auto;text-align:center}
        #liveCourt main {box-sizing:border-box;min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(8px,1.6vh,22px);padding:68px 3vw 16px;margin:auto;max-width:1240px}
        #liveCourt small {display:block;text-transform:uppercase;letter-spacing:.09em;font-size:clamp(12px,1.6vw,19px);font-weight:750;color:#bef36d;margin-bottom:4px}
        #liveCourt .sides {display:grid;grid-template-columns:1fr 1fr;width:100%;font-weight:800;font-size:clamp(20px,min(4vw,5vh),54px);line-height:1.16}
        #liveCourt .sides>div {padding:4px 6px;overflow-wrap:anywhere}
        #liveCourt .sides>div+div {border-left:1px solid #ffffff45}
        #liveCourt .sides>div+div small {color:#8ae1ed}
        #liveCourt .bench {font-size:clamp(16px,2.2vw,28px);line-height:1.3;overflow-wrap:anywhere;width:100%}
        #liveCourt .bench b {color:#c6d2d2}
        #liveCourt .upcoming {width:100%;border-radius:16px;background:#ffffff10;padding:clamp(9px,1.6vh,20px) 0}
        #liveCourt .upcoming .sides {font-size:clamp(18px,min(3vw,4vh),40px);margin:4px 0 8px}
        #liveCourt .actions {display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap}
        @media(max-height:540px){#liveCourt main{padding-top:62px;gap:6px}#liveCourt .actions{position:sticky;bottom:0;background:var(--charcoal);padding:5px;width:100%}}
      `}</style>
      <main>
      <div>
        <small>{lineup ? 'Game ' + lineup.number : 'Game'} · In progress</small>
        <div style={{fontFamily:'var(--font-display)',fontWeight:800,fontSize:'clamp(60px,min(24vw,23vh),260px)',lineHeight:1,
          color:overThreshold ? 'var(--danger)' : 'var(--white)',fontVariantNumeric:'tabular-nums'}}>
          {formatElapsed(elapsedMs)}
        </div>
      </div>
      {sides(subGame)}
      {lineup && <>
        <div className="bench"><b>Resting now · </b>{lineup.rest.join(', ') || 'Nobody'}</div>
        <div className="upcoming">
          <small style={{color:'white'}}>Up next · Game {lineup.number+1}</small>
          {lineup.next ? <>
            {sides(lineup.next)}
            <div className="bench"><b>Resting next · </b>{lineup.next.rest.join(', ') || 'Nobody'}</div>
          </> : lineup.count < 4 ? 'Need four players for doubles' : error ? 'Projection unavailable' : 'Checking lineup…'}
        </div>
      </>}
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
      </main>
    </div>
  );
}