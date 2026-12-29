import { useState } from 'react';
import { useEscape } from '../hooks/useEscape';
import { Shuffle } from 'lucide-react';
import type { Player } from '../types';

interface TeamPickerModalProps {
  players: Player[];
  onClose: () => void;
  onStarted: () => void;
  apiFetch: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
  eventId: string;
}

export default function TeamPickerModal({ players, onClose, onStarted, apiFetch, eventId }: TeamPickerModalProps) {
  useEscape(onClose);
  const names = players.map(p => p.username ?? p.Username ?? '').filter(Boolean);
  const [team1, setTeam1] = useState<string[]>([]);
  const [team2, setTeam2] = useState<string[]>([]);
  const [duration, setDuration] = useState(15);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const togglePlayer = (name: string, team: 1 | 2) => {
    if (team === 1) {
      if (team1.includes(name)) setTeam1(team1.filter(p => p !== name));
      else if (team1.length < 2 && !team2.includes(name)) setTeam1([...team1, name]);
    } else {
      if (team2.includes(name)) setTeam2(team2.filter(p => p !== name));
      else if (team2.length < 2 && !team1.includes(name)) setTeam2([...team2, name]);
    }
  };

  const handleRandomize = () => {
    const shuffled = [...names].sort(() => Math.random() - 0.5);
    const mid = shuffled.length >= 4 ? 2 : 1;
    setTeam1(shuffled.slice(0, mid));
    setTeam2(shuffled.slice(mid, 2 * mid));
  };

  const handleStart = async () => {
    if (!team1.length || team1.length !== team2.length) { setError('Use 1 vs 1 or 2 vs 2'); return; }
    setLoading(true);
    setError('');
    try {
      await apiFetch(`/api/games/${eventId}/startgame`, {
        method: 'POST',
        body: JSON.stringify({ team1, team2, durationMinutes: duration }),
      });
      onStarted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start game');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="team-title" style={{ maxWidth: 520, maxHeight: '92dvh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div className="modal-title" id="team-title">Custom game</div>

        <div style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--gray-700)' }}>Choose your own teams</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleRandomize}><Shuffle size={13} /> Random</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
            <div style={{ background: 'var(--green-light)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--green-dark)', marginBottom: 8 }}>TEAM 1 · SERVES FIRST</div>
              {team1.map(p => (
                <div key={p} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 13 }}>{p}</span>
                  <button onClick={() => togglePlayer(p, 1)} aria-label={`Remove ${p}`} style={{ fontSize: 20, minWidth: 44, minHeight: 36, color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>
                </div>
              ))}
              {team1.length === 0 && <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>No players yet</div>}
            </div>
            <div style={{ background: 'var(--yellow-light)', borderRadius: 'var(--radius-md)', padding: '10px 12px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--yellow-dark)', marginBottom: 8 }}>TEAM 2 · RECEIVES FIRST</div>
              {team2.map(p => (
                <div key={p} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 13 }}>{p}</span>
                  <button onClick={() => togglePlayer(p, 2)} aria-label={`Remove ${p}`} style={{ fontSize: 20, minWidth: 44, minHeight: 36, color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>
                </div>
              ))}
              {team2.length === 0 && <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>No players yet</div>}
            </div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--gray-500)', marginBottom: 8 }}>Pick 2 per side for doubles or 1 for singles. Tap a selected player to remove them.</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {names.map(name => {
              const inT1 = team1.includes(name);
              const inT2 = team2.includes(name);
              return (
                <div key={name} style={{ display: 'flex', gap: 4 }}>
                  <button
                    hidden={inT2} disabled={!inT1 && team1.length >= 2} onClick={() => togglePlayer(name, 1)}
                    style={{
                      padding: '10px 14px', minHeight: 44, borderRadius: 'var(--radius-sm)', fontSize: 14, cursor: 'pointer',
                      background: inT1 ? 'var(--green)' : 'var(--gray-100)',
                      color: inT1 ? 'white' : 'var(--gray-700)',
                      border: '1px solid', borderColor: inT1 ? 'var(--green)' : 'var(--gray-300)',
                    }}
                  >1: {name}</button>
                  <button
                    hidden={inT1} disabled={!inT2 && team2.length >= 2} onClick={() => togglePlayer(name, 2)}
                    style={{
                      padding: '10px 14px', minHeight: 44, borderRadius: 'var(--radius-sm)', fontSize: 14, cursor: 'pointer',
                      background: inT2 ? 'var(--yellow-dark)' : 'var(--gray-100)',
                      color: inT2 ? 'white' : 'var(--gray-700)',
                      border: '1px solid', borderColor: inT2 ? 'var(--yellow-dark)' : 'var(--gray-300)',
                    }}
                  >2: {name}</button>
                </div>
              );
            })}
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: 'var(--gray-700)', marginBottom: 16 }}>
          Game length (minutes)
          <input type="number" min={1} max={180} value={duration} onChange={e => setDuration(Number(e.target.value))}
            style={{ width: 70, padding: '4px 8px' }} />
        </label>

        {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 10 }}>{error}</div>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!team1.length || team1.length !== team2.length || !(duration >= 1 && duration <= 180) || loading}
            onClick={handleStart}
          >{loading ? 'Starting...' : 'Start custom game'}</button>
        </div>
      </div>
    </div>
  );
}
