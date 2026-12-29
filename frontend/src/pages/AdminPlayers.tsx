import { useCallback, useEffect, useState, FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../hooks/useApi';
import LabeledInput from '../components/LabeledInput';

interface TextState { smsoptin: boolean; version: string; paused: boolean; optedout: boolean; recaps: boolean }
interface Player extends TextState { uid: number; username: string; phone: string | null; isadmin: boolean; createdat: string; games: number }

const last4 = (p: string | null) => (p ? `···${p.slice(-4)}` : 'no phone');

// Admin-only: add players directly (no group code, no sign-up flow) and remove them.
export default function AdminPlayers() {
  const { apiFetch, username: me } = useAuth();
  const { show, Notification } = useNotification();
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [smsOptIn, setSmsOptIn] = useState(false);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmUid, setConfirmUid] = useState<number | null>(null);
  const [renameUid, setRenameUid] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [pinUid, setPinUid] = useState<number | null>(null);
  const [resetPin, setResetPin] = useState('');
  const [adminUid, setAdminUid] = useState<number | null>(null);

  const [editing, setEditing] = useState<Player | null>(null);
  const [permission, setPermission] = useState(false);

  const load = useCallback(async () => {
    setEditing(null);
    try { setPlayers(await apiFetch<Player[]>('/api/admin/players')); }
    catch (e) { show(e instanceof Error ? e.message : 'Could not load players', 'error'); }
  }, [apiFetch, show]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const updateTexts = async (p: Player) => {
    setBusy(true);
    try {
      const state = await apiFetch<TextState>('/api/admin/players/' + p.uid + '/texts', {
        method: 'PUT', body: JSON.stringify({ enabled: !p.smsoptin, confirmed: permission, version: p.version }),
      });
      setPlayers(list => list?.map(row => row.uid === p.uid ? { ...row, ...state } : row) ?? null);
      setEditing(null);
      show('Texts ' + (state.smsoptin ? 'on' : 'off') + ' for ' + p.username, 'success');
    } catch (err) {
      show(err instanceof Error ? err.message : 'Could not save text settings', 'error');
      await load();
    } finally { setBusy(false); }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/players', { method: 'POST', body: JSON.stringify({ username: name, pin, phoneNumber: phone, smsOptIn, recapOptIn: smsOptIn }) });
      show(`Added ${name.trim()}`, 'success');
      setName(''); setPin(''); setPhone(''); setSmsOptIn(false);
      await load();
    } catch (err) { show(err instanceof Error ? err.message : 'Could not add the player', 'error'); }
    finally { setBusy(false); }
  };

  const remove = async (p: Player) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/players/${p.uid}`, { method: 'DELETE' });
      show(`Removed ${p.username}`, 'success');
      setConfirmUid(null);
      await load();
    } catch (err) { show(err instanceof Error ? err.message : 'Could not remove the player', 'error'); }
    finally { setBusy(false); }
  };

  const rename = async (p: Player) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/players/${p.uid}`, { method: 'PUT', body: JSON.stringify({ username: newName }) });
      show(`Renamed ${p.username} to ${newName.trim()}`, 'success');
      setRenameUid(null);
      await load();
    } catch (err) { show(err instanceof Error ? err.message : 'Could not rename the player', 'error'); }
    finally { setBusy(false); }
  };

  const savePin = async (p: Player) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/players/${p.uid}/pin`, { method: 'POST', body: JSON.stringify({ pin: resetPin }) });
      show(`New PIN set for ${p.username}. Tell them.`, 'success');
      setPinUid(null); setResetPin('');
      await load();
    } catch (err) { show(err instanceof Error ? err.message : 'Could not set the PIN', 'error'); }
    finally { setBusy(false); }
  };

  const setAdmin = async (p: Player, isAdmin: boolean) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/players/${p.uid}/admin`, { method: 'POST', body: JSON.stringify({ isAdmin }) });
      show(isAdmin ? `${p.username} is now an admin` : `${p.username} is no longer an admin`, 'success');
      setAdminUid(null);
      await load();
    } catch (err) { show(err instanceof Error ? err.message : 'Could not change admin access', 'error'); }
    finally { setBusy(false); }
  };

  const card = { padding: 16, marginTop: 16 } as const;
  return (
    <div>
      {Notification}
      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Add a player</h2>
        <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 14 }}>
          No group code needed. Tell the player their username and PIN so they can sign in.
        </p>
        <form onSubmit={add}>
          <LabeledInput label="Username" value={name} onChange={value => { setName(value); setSmsOptIn(false); }} maxLength={30} required autoComplete="off" />
          <LabeledInput label="4-digit PIN" value={pin} onChange={setPin} numeric maxLength={4} required autoComplete="off" />
          <LabeledInput label="Mobile phone number" value={phone} onChange={value => { setPhone(value); setSmsOptIn(false); }} numeric maxLength={15} required autoComplete="off" />
          <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer', margin: '12px 0 18px', lineHeight: 1.4 }}>
            <input type="checkbox" checked={smsOptIn} disabled={busy} onChange={e => setSmsOptIn(e.target.checked)}
              style={{ width: 22, height: 22, flexShrink: 0, marginTop: 2, accentColor: 'var(--green)' }} />
            <span>
              <strong>Enable scheduling and daily recap texts</strong>
              <span style={{ display: 'block', fontSize: 14 }}>I confirm this player agreed to receive recurring BARn Boys scheduling messages, reminders and daily recaps at this number.</span>
              <small style={{ display: 'block', marginTop: 4 }}>Message frequency varies. Message and data rates may apply. Reply STOP to opt out.</small>
            </span>
          </label>
          <button type="submit" className="btn btn-primary btn-block" style={{ minHeight: 44, justifyContent: 'center' }} disabled={busy || !name.trim() || pin.length !== 4 || phone.length < 10}>Add player</button>
        </form>
      </section>

      <section className="card" style={card}>
        <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Players{players ? ` (${players.length})` : ''}</h2>
        {!players && <p style={{ color: 'var(--gray-500)', fontSize: 14 }}>Loading...</p>}
        {players?.length === 0 && <p style={{ color: 'var(--gray-500)', fontSize: 14 }}>No players yet.</p>}
        <p style={{fontSize:13,color:'var(--gray-700)'}}>Tap Texts on or Texts off to change a player’s notifications.</p>
        {players?.map(p => {
          const open = editing === p;
          const locked = p.smsoptin ? '' : p.optedout ? 'Player opted out. They can opt back in under Settings. If they sent STOP, they must reply START.'
            : !/^[0-9]{10,15}$/.test(p.phone || '') ? 'A valid mobile number is needed in Settings.' : '';
          const status = p.smsoptin ? 'Texts on' : 'Texts off';
          return <div key={p.uid} style={{borderTop:'1px solid var(--line)',marginTop:14,paddingTop:14}}>
            <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
              <div style={{flex:'1 1 124px',overflowWrap:'anywhere'}}>
                <strong>{p.username}</strong> {p.isadmin && <span className="badge badge-green">admin</span>}
                <div style={{fontSize:13,color:'var(--gray-500)'}}>{last4(p.phone)} · {p.games} recorded {p.games === 1 ? 'game' : 'games'}</div>
              </div>
              <button type="button" className={'btn btn-sm btn-pill '+(p.smsoptin?'btn-primary':'btn-secondary')}
                style={{minHeight:44,gap:9}} disabled={busy || !!locked} aria-expanded={open} aria-label={status+' for '+p.username}
                onClick={() => { setEditing(open ? null : p); setPermission(false); }}>
                {status}
                <span aria-hidden="true" style={{display:'flex',justifyContent:p.smsoptin?'flex-end':'flex-start',width:34,borderRadius:14,padding:3,background:p.smsoptin?'#bef36d':'var(--gray-300)'}}>
                  <span style={{width:14,height:14,borderRadius:'50%',background:p.smsoptin?'var(--green)':'var(--gray-700)'}} />
                </span>
              </button>
            </div>
            {locked && <p style={{fontSize:13,color:'var(--gray-700)',marginTop:6}}>{locked}</p>}
            {open && <div style={{padding:12,marginTop:10,background:'var(--gray-100)',borderRadius:8,fontSize:14,overflowWrap:'anywhere'}}>
              <strong>Turn texts {p.smsoptin ? 'off' : 'on'} for {p.username}?</strong>
              {p.smsoptin ? <p>Pause all texts, including reminders and daily recaps. Their recap preference will be saved.</p> :
                <label style={{display:'flex',gap:10,marginTop:8,cursor:'pointer'}}>
                  <input type="checkbox" style={{width:22,height:22,flexShrink:0,accentColor:'var(--green)'}} checked={permission} disabled={busy} onChange={e=>setPermission(e.target.checked)} />
                  <span>I confirm {p.username} agreed to receive scheduling texts, reminders and weekly results{p.recaps ? ', plus daily recaps' : ''} at {last4(p.phone)}.
                    {!p.recaps && <strong> Daily recaps will stay off.</strong>}
                  </span>
                </label>}
              <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>
                <button className="btn btn-primary" style={{minHeight:44}} disabled={busy || (!p.smsoptin && !permission)} onClick={()=>updateTexts(p)}>Turn texts {p.smsoptin ? 'off' : 'on'}</button>
                <button className="btn btn-secondary" style={{minHeight:44}} disabled={busy} onClick={()=>setEditing(null)}>Cancel</button>
              </div>
            </div>}
            <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginTop:10}}>
              {pinUid !== p.uid && <button className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} disabled={busy} onClick={() => { setPinUid(p.uid); setResetPin(''); }}>Reset PIN</button>}
              {p.username.toLowerCase() !== me?.toLowerCase() && adminUid !== p.uid && <button className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} disabled={busy} onClick={() => setAdminUid(p.uid)}>{p.isadmin ? 'Remove admin' : 'Make admin'}</button>}
              {renameUid !== p.uid && <button className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} disabled={busy} onClick={() => { setRenameUid(p.uid); setNewName(p.username); }}>Rename</button>}
              {p.username.toLowerCase() !== me?.toLowerCase() && confirmUid !== p.uid && (
                <button className="btn btn-danger btn-sm" style={{ minHeight: 44 }} disabled={busy} onClick={() => setConfirmUid(p.uid)}>Remove</button>
              )}
            </div>
            {pinUid === p.uid && (
              <div style={{ marginTop: 10 }}>
                <LabeledInput label={`New 4-digit PIN for ${p.username}`} value={resetPin} onChange={setResetPin} numeric maxLength={4} autoComplete="off" />
                <p style={{ fontSize: 12, color: 'var(--gray-500)', margin: '-14px 0 10px' }}>They are signed out everywhere and use this PIN next time. Tell them what it is.</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" style={{ minHeight: 44 }} disabled={busy || resetPin.length !== 4} onClick={() => savePin(p)}>Set PIN</button>
                  <button className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setPinUid(null)}>Cancel</button>
                </div>
              </div>
            )}
            {adminUid === p.uid && (
              <div role="alert" style={{ marginTop: 10, padding: 12, background: 'var(--yellow-light)', borderRadius: 'var(--radius-md)', fontSize: 14 }}>
                {p.isadmin ? <>Take admin access away from <strong>{p.username}</strong>?</> : <>Make <strong>{p.username}</strong> an admin? They will be able to text players, record scores and add or remove players.</>}
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => setAdmin(p, !p.isadmin)}>{p.isadmin ? 'Yes, remove admin' : 'Yes, make admin'}</button>
                  <button className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setAdminUid(null)}>Cancel</button>
                </div>
              </div>
            )}
            {renameUid === p.uid && (
              <div style={{ marginTop: 10 }}>
                <LabeledInput label="New username" value={newName} onChange={setNewName} maxLength={30} autoComplete="off" />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" style={{ minHeight: 44 }} disabled={busy || !newName.trim() || newName.trim() === p.username} onClick={() => rename(p)}>Save name</button>
                  <button className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setRenameUid(null)}>Cancel</button>
                </div>
              </div>
            )}
            {confirmUid === p.uid && (
              <div role="alert" style={{ marginTop: 10, padding: 12, background: 'var(--danger-light)', borderRadius: 'var(--radius-md)', fontSize: 14 }}>
                Remove <strong>{p.username}</strong> for good?{p.games > 0 && <> They are in <strong>{p.games}</strong> recorded {p.games === 1 ? 'game' : 'games'}; those results will change.</>} This can't be undone.
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button className="btn btn-danger" style={{ minHeight: 44 }} disabled={busy} onClick={() => remove(p)}>Yes, remove</button>
                  <button className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setConfirmUid(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>;
        })}
      </section>
    </div>
  );
}
