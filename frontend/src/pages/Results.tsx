import {highlightURL} from '../../../backend/src/recapHighlights.mjs';
import {DaySummary} from './DailyMatchups';
import { useState, useEffect, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Printer, ClipboardList } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../context/AuthContext';
import type { ResultsSummary } from '../types';
import { PlayerStatsTable, ProjectionStats, shortDate } from '../components/StatsTables';

// Dates are 'YYYY-MM-DD' strings, so month arithmetic never shifts with the browser's timezone.
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function monthRange(ymd: string, step: number): [string, string] {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1 + step, 1));
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  return [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(lastDay(y, m))}`];
}
// 'October 2026' when the range is one calendar month (the current month counts up to today)
function monthName(from: string, to: string): string | null {
  if (from.slice(0, 7) !== to.slice(0, 7) || !from.endsWith('-01')) return null;
  return new Date(`${from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Sessions in a date range, each opening its report page, and the combined summary of all their games.
export default function Results() {
  const { username } = useAuth();
  const [range, setRange] = useState<[string, string] | null>(null); // null: this month, as the server counts it
  const { data, loading, error } = useApi<ResultsSummary>(range ? `/api/games/results?from=${range[0]}&to=${range[1]}` : '/api/games/results');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  useEffect(() => { if (data) { setFrom(data.from); setTo(data.to); } }, [data]);

  const apply = (e: FormEvent) => { e.preventDefault(); if (from && to) setRange([from, to]); };
  const month = data && monthName(data.from, data.to);
  const first = data?.sessions[0], last = data?.sessions[data.sessions.length - 1];

  return (
    <div className="fade-in">
      <div className="no-print" style={{ marginBottom: 20 }}>
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:8}}>
          <div className="page-title">Results</div>
          <Link className="btn btn-primary" to="/player-analytics">BARnalytics <ChevronRight size={16}/></Link>
        </div>
        <div className="page-subtitle">Every session's games and player stats, in the format of the monthly report</div>
      </div>

      {username ? <DailyRecap /> : <Link to="/login?next=%2Fhistory">Sign in for daily recaps</Link>}
      <form className="no-print results-range" onSubmit={apply}>
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Previous month" disabled={!data} onClick={() => data && setRange(monthRange(data.from, -1))}><ChevronLeft size={14} /></button>
        <label>From <input type="date" className="settings-input" value={from} onChange={e => setFrom(e.target.value)} required /></label>
        <label>To <input type="date" className="settings-input" value={to} onChange={e => setTo(e.target.value)} required /></label>
        <button type="submit" className="btn btn-primary btn-sm">Show</button>
        <button type="button" className="btn btn-secondary btn-sm" aria-label="Next month" disabled={!data} onClick={() => data && setRange(monthRange(data.from, 1))}><ChevronRight size={14} /></button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()} style={{ marginLeft: 'auto' }}><Printer size={13} /> Print</button>
      </form>

      {loading && <div style={{ textAlign: 'center', padding: 60, color: 'var(--gray-500)' }}>Loading...</div>}
      {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 12 }}>{error}</div>}

      {data && !loading && (data.sessions.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon"><ClipboardList size={40} color="var(--gray-300)" /></div>
          <div className="empty-title">No games recorded in these dates</div>
          <div>Pick another month, or finish a game in an event to see it here</div>
        </div>
      ) : (
        <>
          <div className="report-page">
            <h1 className="report-title">{month ? `${month} — ` : ''}Combined Summary</h1>
            <div className="report-subtitle">Counted games only ({shortDate(first!.gametime)} – {shortDate(last!.gametime)})</div>
            {!username&&<Link className="no-print" to="/login?next=%2Fhistory">Sign in to see BAR ratings</Link>}
            {data.stats.length ? <PlayerStatsTable rows={data.stats} combined highlight={username} period={{from:data.from,to:data.to}} />
              : <p style={{textAlign:'center'}}>No counted games. Open a session below to see all scores.</p>}
            <ProjectionStats summary={data.projectionStats}/>
          </div>

          <h2 className="report-heading no-print" style={{ marginTop: 32 }}>Sessions</h2>
          <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.sessions.map(s => (
              <Link key={s.gid} to={`/history/${s.gid}`} className="row-item" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>Pickleball — {shortDate(s.gametime)}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2, textTransform: 'capitalize' }}>{s.location}</div>
                </div>
                <div style={{ fontSize: 13, color: 'var(--gray-500)' }}>{s.played} played · {s.games} counted</div>
                <ChevronRight size={16} color="var(--gray-500)" />
              </Link>
            ))}
          </div>
        </>
      ))}
    </div>
  );
}

export function RecapClips({links,remove}:{links?:string[];remove?:(index:number)=>void}) {
  if (!links?.length) return null;
  return <section style={{display:'grid',gap:8,minWidth:0}}>
    <strong>Video highlights</strong>
    {links.map((raw,i)=>{
      const url=highlightURL(raw);
      if(!url)return null;
      return <div key={url} style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
        <a className="btn btn-secondary btn-sm" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          {remove?'Preview':'Watch'} clip {i+1} · {url.startsWith('https://drive.')?'Google Drive':'YouTube'} ↗
        </a>
        {remove&&<button type="button" className="btn btn-secondary btn-sm" aria-label={'Remove clip '+(i+1)} onClick={()=>remove(i)}>Remove</button>}
      </div>;
    })}
    <small>Opens in a new tab. The video host controls who can watch.</small>
  </section>;
}

export type Recap = {
  highlightLinks?:string[];
  notes?: {name:string;record:string;text:string}[]; ai?:boolean;
  date: string; headline: string; awards: string[]; roast: string;
  stats: ResultsSummary['stats']; eligible: boolean; subscribed: boolean; enabled: boolean; published?:boolean; summary?:string;
};

function DailyRecap() {
  const { apiFetch } = useAuth();
  const requested = new URLSearchParams(window.location.search).get('recap') || '';
  const [date, setDate] = useState(requested);
  const [data, setData] = useState<Recap | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    apiFetch<Recap>('/api/recap' + (date ? '?date=' + encodeURIComponent(date) : ''))
      .then(value => { if (active) setData(value); })
      .catch(() => { if (active) setError('Could not load this recap. Try another date.'); });
    return () => { active = false; };
  }, [date, apiFetch]);

  async function toggle() {
    if (!data || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch<{ subscribed: boolean }>('/api/recap', {
        method: 'PUT', body: JSON.stringify({ subscribe: !data.subscribed }),
      });
      setData({ ...data, subscribed: result.subscribed });
    } catch { setError('Preference could not be saved. Check your phone in Settings.'); }
    finally { setBusy(false); }
  }

  return <details className="no-print" open={!!requested} style={{border:'1px solid currentColor',borderRadius:14,padding:16,marginBottom:20}}>
    <summary style={{cursor:'pointer',fontWeight:800}}>The BARn Burner · Daily recap &amp; text preferences</summary>
    <div style={{display:'grid',gap:14,marginTop:16,minWidth:0}}>
      <label>Play date <input className="settings-input" type="date" disabled={busy} value={date || data?.date || ''} onChange={e=>setDate(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <span>Loading the scorebook…</span>}
      {data && <>
        <Breakdown data={data} />
        <DaySummary date={data.date} />
        <strong>Daily texts · {data.subscribed ? 'Subscribed' : 'Off'}</strong>
        <p>Get an illustrated recap by MMS or a text link with your record, group stats and roast. Subscribed players who played are included by default. The organizer can include other subscribers for that day. One recap per day after approval. Message and data rates may apply. Reply STOP to stop all texts.</p>
        {!data.enabled && <small>Recaps require manual approval.</small>}
        {data.eligible || data.subscribed ? <button className="btn btn-secondary" disabled={busy} type="button" onClick={toggle}>
          {busy ? 'Saving…' : data.subscribed ? 'Turn off daily recaps' : 'Subscribe to daily recap texts'}
        </button> : <Link to="/settings">Enable scheduling texts in Settings first</Link>}
      </>}
    </div>
  </details>;
}

function Cover({date}:{date:string}){
  const {apiFetch}=useAuth();
  const [image,setImage]=useState('');
  useEffect(()=>{
    let active=true;
    apiFetch<{image:string}>('/api/recap/cover?date='+encodeURIComponent(date))
      .then(r=>{if(active)setImage(r.image);}).catch(()=>{if(active)setImage('failed');});
    return ()=>{active=false;};
  },[date,apiFetch]);
  if(!image||image==='failed')return null;
  return <figure style={{margin:'0 auto',width:'100%',maxWidth:540}}>
    <img src={image} alt={'The BARn Burner illustrated recap for '+date} style={{width:'100%',borderRadius:6}}/>
    <a className="btn btn-secondary btn-sm" href={image} download={'BARn-Burner-'+date+'.jpg'}>Save cover</a>
  </figure>;
}

export function Breakdown({data}:{data:Recap}){
  const {username}=useAuth();
  return <div style={{display:'grid',gap:12,minWidth:0,gridTemplateColumns:'minmax(0,1fr)'}}>
        {data.published && <Cover key={data.date+data.roast} date={data.date}/> }
        <h2 className="report-heading">{data.headline}</h2>
        {data.summary&&<p style={{whiteSpace:"pre-wrap"}}>{data.summary}</p>}
        {data.published&&<RecapClips links={data.highlightLinks}/>}
        {data.awards.map(item=><div key={item}>{item}</div>)}
        {data.roast && <div style={{borderLeft:'4px solid #e29b32',padding:'8px 14px'}}><strong>Roast of the day</strong><p>{data.roast}</p></div>}
        {data.stats.length > 0 && <div style={{overflowX:'auto'}}><PlayerStatsTable rows={data.stats} combined highlight={username} /></div>}

    {!!data.notes?.length && <>
      <h3>Player report</h3>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:10}}>
        {data.notes.map(p=><article key={p.name} style={{background:'var(--green-light)',color:'var(--green-dark)',padding:14,borderRadius:12}}>
          <strong>{p.name} · {p.record}</strong>
          <p style={{fontSize:14,lineHeight:1.5,marginTop:6}}>{p.text}</p>
        </article>)}
      </div>
      <small>Compared with the previous 30 days. Changes require 5 prior games and 3 today. Upsets compare average prior win rates, adding two wins and two losses per player to reduce small-sample effects. Rivalries count games on opposite sides.</small>
    </>}
  </div>;
}
