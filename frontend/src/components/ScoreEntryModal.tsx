import { useEffect, useState, FormEvent } from 'react';
import type { SubGame } from '../types';
import LabeledInput from './LabeledInput';
import { useEscape } from '../hooks/useEscape';

interface ScoreEntryModalProps {
  subGame: SubGame;
  onClose: () => void;
  onEnded: (uncounted: boolean) => void;
  apiFetch: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
  test?: boolean;
  correcting?: boolean; // fix the score of a finished game instead of finishing a live one
}

export default function ScoreEntryModal({ subGame, onClose, onEnded, apiFetch, test = false, correcting = false }: ScoreEntryModalProps) {
  useEscape(onClose);
  const [team1score, setTeam1score] = useState(correcting ? String(subGame.team1score) : '');
  const [team2score, setTeam2score] = useState(correcting ? String(subGame.team2score) : '');
  const [uncounted, setUncounted] = useState(test);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [players,setPlayers]=useState<string[]>([]);
  const [seats,setSeats]=useState([subGame.team1,subGame.team2]);
  const [singles,setSingles]=useState(subGame.team1.length===1 && subGame.team2.length===1);
  useEffect(()=>{
    if (test) return;
    apiFetch<{username:string}[]>('/api/admin/players').then(rows=>setPlayers(rows.map(r=>r.username).sort())).catch(()=>setError('Could not load the player list. Reopen to retry.'));
  },[apiFetch,test]);
  const size=singles?1:2;
  const valid=seats.every(side=>side.length===size && Array.from(side).every(Boolean)) && new Set(seats.flat()).size===2*size;
  function choose(side:number,slot:number,name:string){
    const next=seats.map(row=>[...row]);
    const prev=next[side][slot]||'';
    if(name) for(const row of next){const idx=row.indexOf(name);if(idx>=0) row[idx]=prev;}
    next[side][slot]=name;
    setSeats(next);
  }
  const picker=(side:number)=><div style={{display:'grid',gap:6}}>
    {Array.from({length:Math.max(size,seats[side].length)},(_,slot)=>
      <div key={slot} style={{display:'flex',minWidth:0}}>
        <select aria-label={`Team ${side+1} player ${slot+1}`} style={{width:'100%',minWidth:0,minHeight:40}} value={seats[side][slot]||''} onChange={e=>choose(side,slot,e.target.value)}>
          <option value="">Choose…</option>
          {[...new Set([...players,...seats.flat().filter(Boolean)])].map(n=><option key={n} value={n}>{n}</option>)}
        </select>
        <button type="button" aria-label={'Remove '+seats[side][slot]} onClick={()=>setSeats(seats.map((row,j)=>j===side?row.filter((_,i)=>i!==slot):row))} style={{minWidth:32}}>×</button>
      </div>)}
  </div>;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading || !valid) return;
    if ((!team1score || !team2score) && !(uncounted && !team1score && !team2score)) {
      setError(uncounted ? 'Enter both scores or leave both blank.' : 'Enter scores for both teams');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await apiFetch(`/api/games/subgame/${subGame.sgid}/${correcting ? 'score' : uncounted ? 'uncounted' : 'end'}`, {
        method: correcting ? 'PUT' : 'POST',
        body: JSON.stringify({ team1:seats[0],team2:seats[1],original:{team1:subGame.team1,team2:subGame.team2,s1:subGame.team1score,s2:subGame.team2score}, team1score: team1score ? Number(team1score) : null, team2score: team2score ? Number(team2score) : null }),
      });
      onEnded(uncounted);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record score');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={test||correcting?"modal":"modal gd-score-modal"} role="dialog" aria-modal="true" aria-labelledby="score-title" style={{ maxWidth: 540, maxHeight: '92dvh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div className="modal-title" id="score-title">{test ? 'Enter scores' : correcting ? 'Edit players & score' : 'Enter Final Score'}</div>
        <form onSubmit={handleSubmit}>
          {test ? <p style={{marginBottom:12}}>Test only. Enter both scores or leave both blank.</p> : <div style={{marginBottom:12}}>
            <button className="btn btn-secondary btn-sm" type="button" onClick={()=>setSingles(!singles)}>{singles?'Switch to doubles':'Switch to singles'}</button>
            <button className="btn btn-secondary btn-sm" type="button" onClick={()=>setSeats([seats[1],seats[0]])}>Swap lineups</button>
            <p style={{fontSize:13,marginTop:8}}>Choose a seated player to swap places. × removes them from this game only. Scores stay with their columns.</p>
            {!valid && <p role="alert">Select {size} distinct player{singles?'':'s'} per side. Remove any extras.</p>}
          </div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
            {/* columns stretch and the team cards grow, so both score boxes line up even when a label wraps */}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ flex: 1, background: 'var(--green-light)', borderRadius: 'var(--radius-md)', padding: '10px 12px', marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--green-dark)', marginBottom: 4 }}>TEAM 1 · SERVED FIRST</div>
                <div style={{ fontSize: 13 }}>{test ? seats[0].join(" & ") : picker(0)}</div>
              </div>
              <LabeledInput label="Team 1 score" type="number" min={0} max={99} value={team1score} onChange={v => { setTeam1score(v); setError(''); }} required={!uncounted} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ flex: 1, background: 'var(--yellow-light)', borderRadius: 'var(--radius-md)', padding: '10px 12px', marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--yellow-dark)', marginBottom: 4 }}>TEAM 2</div>
                <div style={{ fontSize: 13 }}>{test ? seats[1].join(" & ") : picker(1)}</div>
              </div>
              <LabeledInput label="Team 2 score" type="number" min={0} max={99} value={team2score} onChange={v => { setTeam2score(v); setError(''); }} required={!uncounted} />
            </div>
          </div>
          {!test && !correcting && (
            <label style={{ display: 'flex', gap: 12, padding: 12, marginBottom: 14, cursor: 'pointer', background: uncounted ? 'var(--yellow-light)' : 'var(--gray-100)' }}>
              <input type="checkbox" checked={uncounted} disabled={loading}
                style={{ width: 22, height: 22, flexShrink: 0, accentColor: 'var(--green)' }}
                onChange={e => { setUncounted(e.target.checked); setError(''); }} />
              <span><strong>Don’t count this game</strong>
                <span style={{ display: 'block', fontSize: 13 }}>Keep the rotation. Skip stats, BAR and recaps. Both scores can be blank.</span>
              </span>
            </label>
          )}
          {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 10 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={loading||!valid}>{loading ? 'Saving...' : test ? 'Save test game' : uncounted ? 'End without counting' : 'Save Score'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
