import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronUp, Radio } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../context/AuthContext';

interface Day { status: string; day: number; date: string; gid: number; time: string; location: string; players: string[]; me: boolean }
interface Week { weekStart: string; range: string; days: Day[] }

const dateLabel = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone:'America/Chicago' }) + ' CT';

type Match = {team1:string[]; team2:string[]; rest:string[]};
type Preview = {status:string; offset:number; active:Match|null; rows:(Match & {win:number})[]; limited:boolean};

function Lineup({day}:{day:Day}) {
  const {data,error,refetch} = useApi<Preview>('/api/games/' + day.gid + '/projection');
  const [limit,setLimit] = useState(6);
  useEffect(() => {
    if (!data || data.status === 'completed' || error) return;
    const refresh = () => { if (!document.hidden) refetch(); };
    const timer = window.setInterval(refresh, data.status === 'in_progress' ? 15000 : 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [data,error,refetch]);
  if (error) return <div role="alert">{error} <button className="btn btn-secondary" onClick={refetch}>Retry</button></div>;
  if (!data) return <p role="status">Checking the lineup…</p>;
  if (data.status === 'completed') return <Link className="btn btn-secondary" to={'/history/'+day.gid}>View results</Link>;
  const {rows,active,offset} = data;
  const first = offset + (active ? 2 : 1);
  return <section aria-label={'Lineup for '+dateLabel(day.date)} style={{fontSize:14,overflowWrap:'anywhere'}}>
    {active && <div style={{background:'var(--green-dark)',color:'white',padding:12,borderRadius:8,marginTop:12}}>
      <strong style={{color:'#bef36d'}}>PLAYING NOW · GAME {offset+1}</strong>
      <div>{active.team1.join(' & ')} vs. {active.team2.join(' & ')}</div>
      <div>Resting now · {active.rest.join(', ') || 'Nobody'}</div>
    </div>}
    {!rows.length ? <p style={{marginTop:12}}>Four active players are needed for a doubles lineup.</p> : <>
      <p style={{fontSize:13,margin:'12px 0'}}>Win chances use finalized doubles results. Upcoming lineups refresh after each completed session; teams and rests may change with the roster.
        {data.limited && ' Limited history for some players. New players start at the same baseline.'}</p>
      {rows.slice(0,limit).map(({team1,team2,rest,win},i) =>
        <article key={first+i} style={{padding:'12px 0',borderTop:'1px solid var(--line)'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:6}}>
            <strong>Game {first+i}</strong>
            <small style={{fontWeight:600,color:'var(--gray-700)'}}>{win===50?'Even matchup':win>50?'Serving team favored':'Receiving team favored'}</small>
          </div>
          {[team1,team2].map((team,j) => {
            const pct = j ? 100-win : win;
            return <div key={j} style={{display:'grid',gridTemplateColumns:'58px minmax(0,1fr) 44px',gap:6,alignItems:'center',padding:'5px 0'}}>
              <small>{j?'Receive':'Serve'}</small><b>{team.join(' & ')}</b>
              <strong style={{textAlign:'right',color:pct>50?'var(--green)':'var(--gray-700)'}}>{pct}%</strong>
            </div>;
          })}
          <div style={{height:5,background:'#9dc2cc',borderRadius:4,overflow:'hidden',margin:'2px 0 8px'}}>
            <div style={{height:'100%',width:win+'%',background:'var(--green)'}} />
          </div>
          <div style={{background:'var(--gray-100)',padding:'5px 9px',borderRadius:5}}><b>Rest</b> · {rest.join(', ') || 'Nobody'}</div>
        </article>)}
      {limit < rows.length && <button className="btn btn-secondary btn-block" onClick={()=>setLimit(limit+6)}>Show 6 more games</button>}
    </>}
  </section>;
}

function WeekCard({ title, week }: { title: string; week: Week }) {
  const [open,setOpen] = useState<number|null>(null);
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 2 }}>{title}</h2>
      <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 10 }}>{week.range}</p>
      {week.days.length === 0 && <div className="card" style={{ padding: 16, color: 'var(--gray-500)', fontSize: 14 }}>No schedule posted yet.</div>}
      {week.days.map(d => (
        <div key={d.gid} className="card" style={{ padding: 16, marginBottom: 12, borderColor: d.me ? 'var(--green)' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 16 }}>{dateLabel(d.date)}</strong>
            <span style={{ fontSize: 13, color: 'var(--gray-700)' }}>{timeLabel(d.time)} at {d.location}</span>
          </div>
          {d.me && d.status !== 'completed' && <span className="badge badge-green" style={{ marginTop: 6 }}>You're playing</span>}
          <p style={{ fontSize: 14, marginTop: 8, overflowWrap: 'anywhere' }}>{d.players.join(', ')}</p>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>
            {d.status === 'completed' ? <Link className="btn btn-secondary" to={'/history/'+d.gid}>View results</Link> : <>
              {d.status === 'in_progress' && <Link to={'/events/'+d.gid} className="btn btn-primary">Live game</Link>}
              <button className="btn btn-secondary" aria-expanded={open===d.gid} style={{minHeight:44}} onClick={()=>setOpen(open===d.gid ? null : d.gid)}>
                {open===d.gid ? <ChevronUp size={16}/> : <ChevronDown size={16}/>} Projected lineup
              </button>
            </>}
          </div>
          {open===d.gid && d.status!=='completed' && <Lineup day={d}/>}
        </div>
      ))}
    </section>
  );
}

// Public page (the link in the confirmation text opens it): no sign-in needed. Signed-in players get their own days marked.
export default function Schedule() {
  const { username } = useAuth();
  const {data,error,refetch} = useApi<{current:Week;next:Week}>('/api/schedule');
  useEffect(() => {
    const refresh = () => { if (!document.hidden) refetch(); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [refetch]);

  return (
    <div className="fade-in" style={{ maxWidth: 640, margin: '0 auto', padding: '16px 16px 40px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20, flexWrap:'wrap' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20 }}>BARNBOY GROUP</div>
        <a href={username ? '/' : '/login'} className="btn btn-secondary btn-sm" style={{ minHeight: 44, justifyContent: 'center' }}>{username ? 'Open the app' : 'Sign in'}</a>
      </header>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
        <div className="page-title">Schedule</div>
        <Link className="btn btn-primary" to="/gameday"><Radio size={17}/> Gameday</Link>
      </div>
      <div className="page-subtitle">Lineups, rest turns and win chances</div>
      {error && <div role="alert" style={{ color: 'var(--danger)', marginTop: 16 }}>{error} <button className="btn btn-secondary" onClick={refetch}>Retry</button></div>}
      {!data && !error && <div style={{ color: 'var(--gray-500)', marginTop: 16 }}>Loading...</div>}
      {data && <>
        <WeekCard title="This week" week={data.current} />
        <WeekCard title="Next week" week={data.next} />
      </>}
    </div>
  );
}
