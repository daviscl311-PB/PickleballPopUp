import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../hooks/useApi';

interface Person { uid: number; username: string; confirmed?: boolean; late?: boolean }
interface Week {
  reminderText: string;
  roster: { uid: number; username: string; smsoptin: boolean }[];
  weekStart: string; range: string; poll: { sentat: string; cutoffat: string; nudgesentat: string | null } | null; nextBlast: { at: string; weekStart: string } | null; summary: { sentat: string } | null;
  settings: Record<string, string>;
  days: Record<string, Person[]>; games: Record<string, { gid: number; time: string; location: string } | null>;
  none: Person[]; unclear: (Person & { raw: string })[]; noReply: { uid: number; username: string; smsoptin: boolean }[];
}

const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const SHORT = ['', 'M', 'T', 'W', 'Th', 'F'];
const shift = (ymd: string, n: number) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8) + n)).toISOString().slice(0, 10);
const dayDate = (week: string, d: number) => new Date(`${shift(week, d - 1)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
const t12 = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const central = { timeZone: 'America/Chicago', timeZoneName: 'short', hour: 'numeric', minute: '2-digit' } as const;
const stampDate = (iso: string) => new Date(iso).toLocaleString('en-US', { ...central, weekday: 'long', month: 'short', day: 'numeric' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-US', { ...central, weekday: 'short' });

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SETTING_FIELDS: { key: string; label: string; long?: boolean; help?: string; day?: boolean }[] = [
  { key: 'blast_day', label: 'Send the weekly question on', day: true },
  { key: 'blast_time', label: 'Weekly question time (venue time, 24h)', help: 'Example 14:00 for 2 PM' },
  { key: 'cutoff_day', label: 'Replies close on', day: true, help: 'The first time after the question goes out. Later replies still count but show as late.' },
  { key: 'cutoff_time', label: 'Replies close at (24h)', help: 'Example 17:00 for 5 PM' },
  { key: 'nudge_hours', label: 'Remind players who have not replied this many hours before replies close', help: 'Example 4 sends it at 1 PM when replies close at 5 PM' },
  { key: 'summary_day', label: 'Send the weekly results text on', day: true },
  { key: 'summary_time', label: 'Weekly results text time (24h)', help: 'Example 21:00 for 9 PM' },
  { key: 'default_time', label: 'Default game time (24h)', help: 'Example 18:00' },
  { key: 'default_location', label: 'Default location' },
  { key: 'reminder_hours', label: 'Send the reminder this many hours before the game' },
  { key: 'blast_text', label: 'Weekly question text', long: true, help: 'Use {range} for the week dates' },
  { key: 'nudge_text', label: 'Reminder text (players who have not replied)', long: true, help: 'Use {range} and {cutoff} (when replies close)' },
  { key: 'summary_text', label: 'Weekly results text', long: true, help: 'Use {range}, {top} (the top three), {you} (their own record) and {link}' },
  { key: 'confirm_text', label: 'Confirmation text', long: true, help: 'Use {days} and {link}' },
  { key: 'removed_text', label: 'Removed-from-schedule text', long: true, help: 'Use {days} and {link}' },
  { key: 'ack_days_text', label: 'Reply received (days)', long: true, help: 'Use {days}' },
  { key: 'ack_none_text', label: 'Reply received (none)', long: true },
  { key: 'unclear_text', label: "Reply not understood", long: true },
];

export default function AdminWeek() {
  const { apiFetch } = useAuth();
  const { show, Notification } = useNotification();
  const [week, setWeek] = useState<Week | null>(null);
  const [weekStart, setWeekStart] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, Set<number>>>({});
  const [times, setTimes] = useState<Record<string, string>>({});
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [fix, setFix] = useState<Record<number, Set<number>>>({});
  const [simUid, setSimUid] = useState(0);
  const [added, setAdded] = useState<Record<number, Person[]>>({}); // players picked by hand for a day (a substitute)
  const [simText, setSimText] = useState('M W F');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Record<number, string>>({}); // one-off text to a day's players
  const [armed, setArmed] = useState<number | null>(null); // the day whose Send button was pressed once

  const [preview,setPreview]=useState<Week|null>(null);
  const [receipt,setReceipt]=useState('');
  async function reviewReminder(ws:string){
    setBusy(true);setReceipt('');
    try{
      const fresh=await apiFetch<Week>('/api/admin/week?weekStart='+ws);
      setPreview(fresh);
    }catch{show('Could not refresh replies. Try again.','error');}
    finally{setBusy(false);}
  }
  async function sendReminder(w:Week){
    setBusy(true);setPreview(null);
    try{
      const result=await apiFetch<{sent:number;failed:number;closed:boolean;changed:boolean;alreadySent:boolean;dry_run:number}>('/api/admin/week/nudge',{
        method:'POST',body:JSON.stringify({weekStart:w.weekStart,preview:{ids:w.noReply.map(p=>p.uid),text:w.reminderText}})
      });
      setReceipt(result.closed?'This poll has closed. No texts sent.':result.changed?'The message changed. Preview again.':result.alreadySent?'Already reminded. Wait two minutes before sending again.':
        `Sent: ${result.sent} · Failed: ${result.failed} · Test mode: ${result.dry_run}. Players who replied or opted out were skipped.`);
      const fresh=await apiFetch<Week>('/api/admin/week?weekStart='+w.weekStart);
      setWeek(current=>current?.weekStart===w.weekStart?fresh:current);
    }catch{setReceipt('Could not verify delivery. Check the text log before retrying.');}
    finally{setBusy(false);}
  }

  const load = useCallback(async (ws?: string | null) => {
    try {
      const w = await apiFetch<Week>(`/api/admin/week${ws ? `?weekStart=${ws}` : ''}`);
      setPreview(null);setReceipt('');setWeek(w); setWeekStart(w.weekStart); setSettings(w.settings); setAdded({});
      const p: Record<string, Set<number>> = {}, t: Record<string, string> = {}, l: Record<string, string> = {};
      for (let d = 1; d <= 5; d++) {
        p[d] = new Set((w.days[d] ?? []).filter(x => x.confirmed).map(x => x.uid));
        const g = w.games[d]; t[d] = g ? hhmm(g.time) : w.settings.default_time; l[d] = g ? g.location : w.settings.default_location;
      }
      setPicks(p); setTimes(t); setPlaces(l);
    } catch (e) { show(e instanceof Error ? e.message : 'Load failed', 'error'); }
  }, [apiFetch, show]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (path: string, method: string, body: object, ok: (r: any) => string, reload = true) => {
    setBusy(true);
    try { const r = await apiFetch(path, { method, body: JSON.stringify(body) }); show(ok(r), 'success'); if (reload) await load(weekStart); }
    catch (e) { show(e instanceof Error ? e.message : 'Failed', 'error'); }
    finally { setBusy(false); }
  };

  const toggle = (d: number, uid: number) => setPicks(prev => { const s = new Set(prev[d]); s.has(uid) ? s.delete(uid) : s.add(uid); return { ...prev, [d]: s }; });
  const btn = (label: string, onClick: () => void, disabled = false, primary = false) => (
    <button className={`btn btn-block ${primary ? 'btn-primary' : 'btn-secondary'}`} style={{ minHeight: 44, justifyContent: 'center' }} disabled={disabled || busy} onClick={onClick}>{label}</button>
  );
  const sendDay = async (d: number) => {
    if (armed !== d) { setArmed(d); return; } // a second press sends, so a stray tap cannot text people
    setArmed(null);
    await act('/api/admin/week/message', 'POST', { weekStart, day: d, text: msg[d] ?? '' },
      r => r.alreadySent ? 'That exact text was just sent.' : `Sent to ${r.sent} ${r.sent === 1 ? 'player' : 'players'}.${r.skipped.length ? ` Texts are off for ${r.skipped.join(', ')}: tell them yourself.` : ''}`, false);
  };
  const label = { display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--gray-700)', marginBottom: 6 } as const;
  const card = { padding: 16, marginTop: 16 } as const;

  if (!week || !weekStart) return <div style={{ color: 'var(--gray-500)', marginTop: 16 }}>Loading...</div>;
  const autoOn = settings.blast_auto === '1';
  const nudgeOn = settings.nudge_auto === '1';
  const summaryOn = settings.summary_auto === '1';
  // When the automatic reminder goes out: nudge_hours before replies close, but never within 2 hours of the question.
  const nudgeAt = week.poll ? new Date(Math.max(new Date(week.poll.cutoffat).getTime() - (Number(settings.nudge_hours) || 0) * 3600e3, new Date(week.poll.sentat).getTime() + 2 * 3600e3)) : null;
  const nudgeNote = !week.poll ? 'Goes out once the weekly question has been sent.'
    : week.poll.nudgesentat ? `Sent ${stamp(week.poll.nudgesentat)}.`
    : nudgeAt && nudgeAt < new Date(week.poll.cutoffat) ? `${nudgeOn ? 'Goes out' : 'Would go out'} ${stamp(nudgeAt.toISOString())}.` : 'Too close to the cutoff to send one.';

  const reminder=preview?.weekStart===weekStart?preview:null;
  const poll=(reminder||week).poll;
  const closed=!!poll && Date.now()>=Date.parse(poll.cutoffat);
  const waiting=poll?(reminder||week).noReply:[];
  return (
    <div>
      {/* week picker */}
      <div className="card" style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <button className="btn btn-secondary" style={{ minHeight: 44 }} disabled={busy} aria-label="Previous week" onClick={() => load(shift(weekStart, -7))}>‹</button>
        <div style={{ textAlign: 'center' }}><div style={{ fontSize: 12, color: 'var(--gray-500)', fontWeight: 700 }}>WEEK OF</div><strong>{week.range}</strong></div>
        <button className="btn btn-secondary" style={{ minHeight: 44 }} disabled={busy} aria-label="Next week" onClick={() => load(shift(weekStart, 7))}>›</button>
      </div>

      <section className="card" style={{...card,borderLeft:'4px solid var(--green)'}}>
        <h2 style={{fontSize:19}}>Remind players who haven’t replied</h2>
        <div style={{ margin: '10px 0', padding: '8px 12px', background: 'var(--green-light)', color: 'var(--green-dark)' }}>
          <div style={{ fontSize: 14 }}>{poll ? 'Replies are late after' : 'Usual reply cutoff'}</div>
          <strong>{poll
            ? <time dateTime={poll.cutoffat}>{stampDate(poll.cutoffat)}</time>
            : `${WEEKDAYS[Number(week.settings.cutoff_day)]} at ${t12(week.settings.cutoff_time)} Central`}</strong>
        </div>
        <p style={{fontSize:14,margin:'8px 0'}}>{!poll?'The exact deadline is set when you send the weekly question.':closed?'Reminders are closed. Late replies still count.':
          waiting.length?'Awaiting a reply ('+waiting.length+'): '+waiting.map(p=>p.username).join(', '):'Everyone eligible has replied.'}</p>
        {!closed&&poll&&<p style={{fontSize:13}}>Only players with texts enabled. Any reply, including “None”, removes a player from this list. {nudgeNote}</p>}
        {reminder&&!closed&&waiting.length>0?<div style={{display:'grid',gap:8,marginTop:12}}>
          <strong>Text preview · {reminder.range}</strong>
          <p style={{whiteSpace:'pre-wrap',background:'var(--gray-100)',padding:12,borderRadius:8}}>{reminder.reminderText}</p>
          <small>Replies are checked again before sending. A manual reminder replaces the automatic reminder for this poll.</small>
          {btn('Confirm reminder to '+waiting.length+' player'+(waiting.length===1?'':'s'),()=>sendReminder(reminder),false,true)}
          {btn('Cancel',()=>setPreview(null))}
        </div>:btn('Preview reminder text',()=>reviewReminder(weekStart),!poll||closed||!waiting.length,true)}
        {receipt&&<p role="status">{receipt}</p>}
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, cursor: 'pointer' }}>
            <input type="checkbox" checked={nudgeOn} style={{ width: 20, height: 20, accentColor: 'var(--green)' }}
              onChange={e => act('/api/admin/week/settings', 'PUT', { nudge_auto: e.target.checked ? '1' : '0' }, () => e.target.checked ? 'Automatic reminder is on' : 'Automatic reminder is off')} />
            <span style={{ fontSize: 14 }}>Send the reminder automatically, {settings.nudge_hours} hours before replies close</span>
          </label>
      </section>

      {/* 1. blast */}
      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>1. Ask who can play</h2>
        <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 12 }}>
          {week.poll ? `Sent ${stamp(week.poll.sentat)}. Replies after ${stampDate(week.poll.cutoffat)} still count and are marked late.` : 'Not sent yet. Players reply with days like M T W Th F, or None.'}
        </p>
        {btn(week.poll ? 'Already sent' : 'Send the weekly question now', () => act('/api/admin/week/blast', 'POST', { weekStart }, r => r.alreadySent ? 'Already sent for this week' : `Sent to ${r.sent} players`), !!week.poll, true)}
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={autoOn} style={{ width: 20, height: 20, accentColor: 'var(--green)' }}
            onChange={e => act('/api/admin/week/settings', 'PUT', { blast_auto: e.target.checked ? '1' : '0' }, () => e.target.checked ? 'Automatic sending is on' : 'Automatic sending is off')} />
          <span style={{ fontSize: 14 }}>Send it automatically every {WEEKDAYS[Number(settings.blast_day)]} at {settings.blast_time}<br /><span style={{ fontSize: 12, color: 'var(--gray-500)' }}>{autoOn ? 'On: real texts go out by themselves.' : 'Off: nothing is sent until you click.'}</span></span>
        </label>
        {week.nextBlast && <p style={{ fontSize: 13, color: 'var(--gray-700)', margin: '0 0 4px 30px' }}>{autoOn ? 'The next question goes out' : 'If you tick this, the next question goes out'} <strong>{stampDate(week.nextBlast.at)}</strong> and asks about the week of {dayDate(week.nextBlast.weekStart, 1)}.</p>}
      </section>

      {/* 2. days */}
      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>2. Pick who plays each day</h2>
        <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 4 }}>Tick the players you want. A player can be available on several days. Ticked players get one text listing their days; everyone else gets nothing.</p>
        {[1, 2, 3, 4, 5].map(d => {
          const people = [...(week.days[d] ?? []), ...(added[d] ?? [])];
          return (
            <div key={d} style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <strong>{DAY_NAMES[d]} <span style={{ fontWeight: 400, color: 'var(--gray-500)' }}>{dayDate(weekStart, d)}</span></strong>
                <span className="badge badge-gray">{people.length} available, {picks[d]?.size ?? 0} picked</span>
              </div>
              {people.length === 0 && <p style={{ fontSize: 13, color: 'var(--gray-500)', margin: '6px 0' }}>Nobody yet.</p>}
              {people.map(p => (
                <label key={p.uid} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, cursor: 'pointer' }}>
                  <input type="checkbox" checked={picks[d]?.has(p.uid) ?? false} onChange={() => toggle(d, p.uid)} style={{ width: 20, height: 20, accentColor: 'var(--green)' }} />
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{p.username}</span>
                  {p.late && <span className="badge badge-yellow">late</span>}
                </label>
              ))}
              <div style={{ marginTop: 6 }}>
                <label htmlFor={`add${d}`} style={label}>Add another player (a substitute)</label>
                <select id={`add${d}`} className="settings-input" value="" style={{ minHeight: 44 }}
                  onChange={e => {
                    const who = week.roster.find(r => r.uid === Number(e.target.value));
                    if (!who) return;
                    setAdded(a => ({ ...a, [d]: [...(a[d] ?? []), { uid: who.uid, username: who.username }] }));
                    toggle(d, who.uid);
                  }}>
                  <option value="">Choose a player…</option>
                  {week.roster.filter(r => !people.some(p => p.uid === r.uid)).map(r => <option key={r.uid} value={r.uid}>{r.username}{r.smsoptin ? '' : ' (texts off)'}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                <div style={{ flex: '1 1 110px' }}><label htmlFor={`t${d}`} style={label}>Time</label><input id={`t${d}`} className="settings-input" type="time" value={times[d] ?? ''} onChange={e => setTimes({ ...times, [d]: e.target.value })} /></div>
                <div style={{ flex: '2 1 160px' }}><label htmlFor={`l${d}`} style={label}>Location</label><input id={`l${d}`} className="settings-input" value={places[d] ?? ''} onChange={e => setPlaces({ ...places, [d]: e.target.value })} /></div>
              </div>
              {week.games[d] && (() => {
                const n = (week.days[d] ?? []).filter(p => p.confirmed).length;
                const text = msg[d] ?? '';
                const when = `${DAY_NAMES[d]} ${dayDate(weekStart, d)}`;
                const preset = (label: string, t: string) => <button type="button" className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} onClick={() => { setMsg({ ...msg, [d]: t }); setArmed(null); }}>{label}</button>;
                return (
                  <details style={{ marginTop: 10 }}>
                    <summary style={{ fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>Message this day's players</summary>
                    <p style={{ fontSize: 13, color: 'var(--gray-500)', margin: '0 0 8px' }}>One text to the {n} {n === 1 ? 'player' : 'players'} picked for {when}. If you changed the time or place, confirm the schedule above first.</p>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                      {preset('Cancelled', `Update: ${when} is cancelled. Sorry for the change.`)}
                      {preset('Time or place changed', `Update: ${when} is now at ${t12(times[d] ?? '18:00')} at ${places[d] ?? 'court 1'}.`)}
                    </div>
                    <label htmlFor={`m${d}`} style={label}>Message</label>
                    <textarea id={`m${d}`} className="settings-input" rows={3} maxLength={280} value={text} onChange={e => { setMsg({ ...msg, [d]: e.target.value }); setArmed(null); }} placeholder="Write the update" />
                    <div style={{ fontSize: 12, color: 'var(--gray-500)', margin: '4px 0 8px' }}>{text.length}/280. "BARnBoy Group:" and "Reply STOP to opt out." are added for you.</div>
                    {btn(armed === d ? `Tap again to text ${n} ${n === 1 ? 'player' : 'players'}` : `Send to ${n} ${n === 1 ? 'player' : 'players'}`, () => sendDay(d), !text.trim() || n === 0, armed === d)}
                  </details>
                );
              })()}
            </div>
          );
        })}
        <div style={{ marginTop: 16 }}>
          {btn('Confirm the schedule and send texts', () => act('/api/admin/week/confirm', 'POST', {
            weekStart, days: Object.fromEntries([1, 2, 3, 4, 5].map(d => [d, { uids: [...(picks[d] ?? [])], time: times[d], location: places[d] }])),
          }, r => `${r.confirmed} confirmed, ${r.removed} told they were removed`), false, true)}
        </div>
      </section>

      {/* needs review / none / no reply */}
      {week.unclear.length > 0 && (
        <section className="card" style={card}>
          <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Needs your review ({week.unclear.length})</h2>
          <p style={{ fontSize: 13, color: 'var(--gray-500)' }}>We couldn't read these replies. Pick the days they meant.</p>
          {week.unclear.map(u => (
            <div key={u.uid} style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 8 }}>
              <strong>{u.username}</strong> <span style={{ color: 'var(--gray-700)' }}>wrote "{u.raw}"</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
                {[1, 2, 3, 4, 5].map(d => (
                  <label key={d} className="btn btn-secondary" style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', cursor: 'pointer', background: fix[u.uid]?.has(d) ? 'var(--green-light)' : undefined }}>
                    <input type="checkbox" style={{ position: 'absolute', opacity: 0 }} checked={fix[u.uid]?.has(d) ?? false}
                      onChange={() => setFix(f => { const s = new Set(f[u.uid]); s.has(d) ? s.delete(d) : s.add(d); return { ...f, [u.uid]: s }; })} />{SHORT[d]}
                  </label>
                ))}
                <button className="btn btn-primary" style={{ minHeight: 44 }} disabled={busy}
                  onClick={() => act('/api/admin/week/set-days', 'POST', { weekStart, uid: u.uid, days: [...(fix[u.uid] ?? [])] }, () => 'Saved')}>Save</button>
              </div>
            </div>
          ))}
        </section>
      )}
      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>Replies so far</h2>
        <p style={{ fontSize: 14 }}><strong>Said none ({week.none.length}):</strong> {week.none.map(n => n.username).join(', ') || '-'}</p>
        <p style={{ fontSize: 14, marginTop: 6 }}><strong>No reply ({week.noReply.length}):</strong> {week.noReply.map(n => n.username).join(', ') || '-'}</p>
      </section>

      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Weekly results text</h2>
        <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 12 }}>
          Texts everyone who gets texts the week's top three, their own record and a link to the leaderboard for that week. {week.summary ? `Sent ${stamp(week.summary.sentat)}.` : 'Not sent for this week yet.'}
        </p>
        {btn("Send this week's results now", () => act('/api/admin/week/summary', 'POST', { weekStart }, r => r.noGames ? 'No finished games this week yet' : r.alreadySent ? 'Just sent. Wait a couple of minutes to send again.' : `Sent to ${r.sent} players`))}
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={summaryOn} style={{ width: 20, height: 20, accentColor: 'var(--green)' }}
            onChange={e => act('/api/admin/week/settings', 'PUT', { summary_auto: e.target.checked ? '1' : '0' }, () => e.target.checked ? 'Automatic results text is on' : 'Automatic results text is off')} />
          <span style={{ fontSize: 14 }}>Send it automatically every {WEEKDAYS[Number(settings.summary_day)]} at {settings.summary_time}<br /><span style={{ fontSize: 12, color: 'var(--gray-500)' }}>{summaryOn ? 'On: real texts go out by themselves.' : 'Off: nothing is sent until you click.'}</span></span>
        </label>
      </section>

      {/* settings */}
      <details className="card" style={card}>
        <summary style={{ fontWeight: 700, cursor: 'pointer', minHeight: 24 }}>Message wording and timing</summary>
        <div style={{ marginTop: 12 }}>
          {SETTING_FIELDS.map(f => (
            <div key={f.key} style={{ marginBottom: 12 }}>
              <label htmlFor={`s-${f.key}`} style={label}>{f.label}</label>
              {f.day
                ? <select id={`s-${f.key}`} className="settings-input" style={{ minHeight: 44 }} value={settings[f.key] ?? '0'} onChange={e => setSettings({ ...settings, [f.key]: e.target.value })}>
                    {WEEKDAYS.map((n, i) => <option key={n} value={String(i)}>{n}</option>)}
                  </select>
                : f.long
                ? <textarea id={`s-${f.key}`} className="settings-input" rows={2} value={settings[f.key] ?? ''} onChange={e => setSettings({ ...settings, [f.key]: e.target.value })} />
                : <input id={`s-${f.key}`} className="settings-input" value={settings[f.key] ?? ''} onChange={e => setSettings({ ...settings, [f.key]: e.target.value })} />}
              {f.help && <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 4 }}>{f.help}</div>}
            </div>
          ))}
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 20, height: 20, accentColor: 'var(--green)' }} checked={settings.ack_replies === '1'} onChange={e => setSettings({ ...settings, ack_replies: e.target.checked ? '1' : '0' })} />
            <span style={{ fontSize: 14 }}>Text players back after they reply (costs one text each)</span>
          </label>
          {btn('Save wording and timing', () => act('/api/admin/week/settings', 'PUT', settings, () => 'Saved'), false, true)}
        </div>
      </details>

      <details className="card" style={card}>
        <summary style={{ fontWeight: 700, cursor: 'pointer', minHeight: 24 }}>Testing tools: pretend a player texted</summary>
        <div style={{ marginTop: 12 }}>
          <label htmlFor="sim-who" style={label}>Player</label>
          <select id="sim-who" className="settings-input" value={simUid} onChange={e => setSimUid(Number(e.target.value))}>
            <option value={0}>Choose a player</option>
            {[...week.noReply, ...week.none, ...week.unclear, ...Object.values(week.days).flat()].filter((p, i, a) => a.findIndex(x => x.uid === p.uid) === i).sort((a, b) => a.username.localeCompare(b.username)).map(p => <option key={p.uid} value={p.uid}>{p.username}</option>)}
          </select>
          <label htmlFor="sim-text" style={{ ...label, marginTop: 10 }}>Their reply</label>
          <input id="sim-text" className="settings-input" value={simText} onChange={e => setSimText(e.target.value)} />
          <div style={{ marginTop: 10 }}>{btn('Simulate this reply', () => act('/api/admin/week/simulate-reply', 'POST', { uid: simUid, text: simText }, () => 'Reply handled'), !simUid)}</div>
        </div>
      </details>
      {Notification}
    </div>
  );
}
