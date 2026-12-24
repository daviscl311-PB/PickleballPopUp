import {SessionBpr} from './BprPanel'
import DailyMatchups from './DailyMatchups';
import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { useApi, useNotification } from '../hooks/useApi';
import { useAuth } from '../context/AuthContext';
import type { SessionReport as Report, SubGame } from '../types';
import { GameResultsTable, PlayerStatsTable, shortDate } from '../components/StatsTables';
import ScoreEntryModal from '../components/ScoreEntryModal';

// One session as a page of the sponsor's report: numbered results, then Player Stats.
export default function SessionReport() {
  const { id } = useParams<{ id: string }>();
  const { username, isAdmin, apiFetch } = useAuth();
  const { data, loading, error, refetch } = useApi<Report>(`/api/games/${id}/report`);
  const { show, Notification } = useNotification();
  const [fixing, setFixing] = useState<SubGame | null>(null);

  return (
    <div className="fade-in">
      {Notification}
      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 8 }}>
        <Link to="/history" style={{ fontSize: 13, color: 'var(--gray-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
          <ArrowLeft size={14} /> All results
        </Link>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link to={`/events/${id}`} className="btn btn-secondary btn-sm">Event</Link>
          <button className="btn btn-secondary btn-sm" onClick={() => window.print()}><Printer size={13} /> Print</button>
        </div>
      </div>

      {loading && <div style={{ textAlign: 'center', padding: 60, color: 'var(--gray-500)' }}>Loading...</div>}
      {error && <div style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</div>}

      {data && (
        <div className="report-page">
          <h1 className="report-title">Pickleball — {shortDate(data.gametime)}</h1>
          <div className="report-subtitle">{data.location}</div>

          {data.games.length === 0 ? (
            <div className="empty-state"><div className="empty-title">No finished games in this session yet</div></div>
          ) : (
            <>
              <TimedResults key={data.gid} report={data}
                onEdit={isAdmin ? g => setFixing({ sgid: g.sgid, team1: g.team1, team2: g.team2, team1score: g.s1, team2score: g.s2, createdat: '' }) : undefined}
              />
              <h2 className="report-heading">Player Stats</h2>
              <PlayerStatsTable rows={data.stats} highlight={username} />
              {username?<SessionBpr key={JSON.stringify(data.games)} id={data.gid}/>:<Link to="/login">Sign in for daily BAR</Link>}
              <DailyMatchups key={data.gid} games={data.games} />
            </>
          )}
        </div>
      )}

      {fixing && (
        <ScoreEntryModal
          subGame={fixing}
          correcting
          onClose={() => setFixing(null)}
          onEnded={() => { show('Score corrected', 'success'); refetch(); }}
          apiFetch={apiFetch}
        />
      )}
    </div>
  );
}
function clock(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function timedResults(games: Report['games'], timers: SubGame[]) {
  const byId = new Map(timers.map(t => [String(t.sgid), t]));
  const players = new Map<string, { total: number; count: number }>();
  const rows = games.map((game, i) => {
    const t = byId.get(String(game.sgid));
    const elapsed = t?.startedat && t.endedat ? Date.parse(t.endedat) - Date.parse(t.startedat) : 0;
    const ms = elapsed > 0 ? elapsed : 0;
    for (const name of new Set([...game.team1, ...game.team2])) {
      const p = players.get(name) ?? { total: 0, count: 0 };
      p.total += ms;
      if (ms) p.count++;
      players.set(name, p);
    }
    return { n: i + 1, ms, left: game.team1.join(' & '), right: game.team2.join(' & '), score: game.s1 + '–' + game.s2 };
  });
  const times = rows.map(r => r.ms).filter(Boolean);
  const total = times.reduce((a, b) => a + b, 0);
  const longest = Math.max(0, ...times);
  const shortest = Math.min(...times);
  const labels = (ms: number) => rows.filter(r => r.ms && clock(r.ms) === clock(ms)).map(r => '#' + r.n).join(', ');
  return { rows, total, count: times.length, longest, shortest, labels,
    players: Array.from(players).sort((a,b) => b[1].total - a[1].total) };
}

function TimedResults({ report, onEdit }: { report: Report; onEdit?: (game: Report['games'][number]) => void }) {
  const { data, error, refetch } = useApi<SubGame[]>('/api/games/' + report.gid + '/subgames');
  const times = data ? timedResults(report.games, data) : null;
  const durations = times?.rows.map(r => r.ms ? clock(r.ms) : 'Untimed');
  return <>
    <GameResultsTable games={report.games} onEdit={onEdit} durations={durations} />
    {error ? <button onClick={() => refetch()}>Retry loading game times</button> : times && <GameTimes times={times} />}
  </>;
}

function GameTimes({ times }: { times: ReturnType<typeof timedResults> }) {
  const { rows, count, total, shortest, longest, labels, players } = times;
  if (!count) return <p>No recorded game times for this session.</p>;
  const ranked = rows.filter(r => r.ms).sort((a,b) => b.ms - a.ms);
  // Include every game tied at the third displayed time.
  const cutoff = Math.floor((ranked[2]?.ms ?? 0) / 1000);
  return <section style={{fontVariantNumeric:'tabular-nums', marginBottom:24}}>
    <h2 className="report-heading">Game times</h2>
    <p style={{fontSize:13,marginBottom:12}}>{count} of {rows.length} timed · Minutes:seconds from start to score entry. Untimed games excluded.</p>
    <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(135px,1fr))', gap:8}}>
      {[['Court time',total,''],['Average',total/count,''],['Shortest',shortest,labels(shortest)],['Longest',longest,labels(longest)]].map(([title,ms,tag]) =>
        <div key={title} style={{padding:10,border:'1px solid #b5c7c1',borderRadius:10}}>
          <div style={{fontSize:13}}>{title}</div>
          <strong style={{fontSize:21}}>{clock(Number(ms))}</strong> <small>{tag}</small>
        </div>)}
    </div>
    <h3 style={{fontSize:15,margin:'16px 0 4px'}}>Longest games</h3>
    {ranked.filter(r => Math.floor(r.ms/1000) >= cutoff).map(r =>
      <div key={r.n} style={{padding:'8px 0',borderBottom:'1px solid #aaa5',fontSize:14}}>
        <div style={{display:'flex',justifyContent:'space-between',marginBottom:4}}>
          <span>Game {r.n}</span><strong>{clock(r.ms)}</strong>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr auto 1fr',gap:8,alignItems:'center',overflowWrap:'anywhere'}}>
          <span>{r.left}</span><strong>{r.score}</strong><span style={{textAlign:'right'}}>{r.right}</span>
        </div>
      </div>)}
    <details style={{marginTop:14}}>
      <summary style={{cursor:'pointer',fontWeight:600}}>Game-by-game times</summary>
      {rows.map(r => <div key={r.n} style={{display:'grid',gridTemplateColumns:'32px 42px 1fr 62px',alignItems:'center',fontSize:13,padding:'6px 0'}}>
        <span style={{gridColumn:'1 / -1',overflowWrap:'anywhere'}}>{r.left} vs. {r.right}</span>
        <span>#{r.n}</span><span>{r.score}</span>
        <span style={{background:'#a0bcb635',borderRadius:6}}><span style={{display:'block',width:r.ms/longest*100+'%',height:10,borderRadius:6,background:'#147568'}} /></span>
        <span style={{textAlign:'right'}}>{r.ms ? clock(r.ms) : 'Untimed'}</span>
      </div>)}
    </details>
    <h3 style={{fontSize:15,margin:'16px 0 6px'}}>Time on court</h3>
    {[['Player','Timed','Total','Avg.'], ...players.map(([name,p]) => [name,String(p.count),p.count ? clock(p.total) : '—',p.count ? clock(p.total/p.count) : '—'])].map((cells,i) =>
      <div key={i} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 48px 67px 57px',fontSize:14,fontWeight:i?400:700,padding:'7px 0',borderBottom:'1px solid #aaa5'}}>
        {cells.map((cell,j) => <span key={j} style={{textAlign:j?'right':'left',overflowWrap:'anywhere'}}>{cell}</span>)}
      </div>)}

  </section>;
}
