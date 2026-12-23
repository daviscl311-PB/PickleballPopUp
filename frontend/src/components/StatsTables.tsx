import {useId,useMemo,useState} from 'react'
import {useApi} from '../hooks/useApi'
import {useAuth} from '../context/AuthContext'
import {rate,type Game} from '../pages/analytics'
import {performance as barScores} from '../pages/bpr'
import type { ReportGame, PlayerStatRow } from '../types';

// Tables in the layout of the sponsor's monthly report: navy headers, close/blowout/shutout row colours, centred numbers.

export const displayName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const team = (names: string[]) => names.map(displayName).join(' & ');
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

// '10/1/26', as the report titles each session
export function shortDate(t: string): string {
  return new Date(t).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' });
}

export function GameResultsTable({ games, onEdit }: { games: ReportGame[]; onEdit?: (game: ReportGame) => void }) {
  return (
    <div className="report-block">
      <div className="report-scroll">
        <table className="report-table report-games">
          <thead>
            <tr>
              <th scope="col">#</th><th scope="col" title="Team 1 serves first">Team 1 (serves)</th><th scope="col">S1</th><th scope="col">S2</th><th scope="col">Team 2</th>
              {onEdit && <th scope="col" className="no-print"><span className="sr-only">Edit</span></th>}
            </tr>
          </thead>
          <tbody>
            {games.map(g => (
              <tr key={g.sgid} className={g.kind ? `row-${g.kind}` : undefined}>
                <td className="num-left">{g.n}</td>
                <td>{team(g.team1)}</td>
                <td>{g.s1}</td>
                <td>{g.s2}</td>
                <td>{team(g.team2)}</td>
                {onEdit && (
                  <td className="no-print">
                    <button className="report-edit" onClick={() => onEdit(g)} aria-label={`Correct score of game ${g.n}`}>Edit</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <table className="report-legend" aria-label="Row colours">
        <tbody>
          <tr><td className="swatch row-close" /><td>Close game (≤2 pts)</td></tr>
          <tr><td className="swatch row-blowout" /><td>Blowout (&gt;6 pts)</td></tr>
          <tr><td className="swatch row-shutout" /><td>Shutout (0 pts)</td></tr>
        </tbody>
      </table>
    </div>
  );
}

const meanings={
  Player:'The player whose results appear in this row. Players are listed by win percentage.',
  'W-L':'Games won and lost during the selected period. For example, 6–3 means six wins and three losses.',
  'Win%':'Wins divided by games played, rounded to the nearest whole percent.',
  BAR:'BARn Adjusted Rating combines quality of wins (50%), performance relative to your partners and opponents (30%) and win rate (20%). Each completed doubles game counts equally. The summary includes players below the leaderboard’s 20-game minimum. A dash means no qualifying games.',
  PF:'Points for. Total points scored by the player’s teams across all games.',
  AvgF:'Average points scored by the player’s team per game. Divide PF by games played.',
  PA:'Points against. Total points scored by opposing teams.',
  AvgA:'Average points allowed per game. Divide PA by games played.',
  '+/-':'Point differential. Points scored minus points allowed. A positive number means the player’s teams outscored their opponents overall.',
  'Srv%':'Percentage of games won when the player’s team served first (Team 1). Shows 0% if there were no such games.',
  'Rcv%':'Percentage of games won when the player’s team received first (Team 2). Shows 0% if there were no such games.',
  Streak:'Consecutive wins or losses ending with the last game in this period. W3 means three straight wins. L2 means two straight losses.',
  AvgMgn:'Average size of the final score gap, whether the player won or lost. A win by 5 and a loss by 3 give an average margin of 4.',
  Close:'Wins and losses in games decided by three points or fewer.'
}
type Column=keyof typeof meanings
export function PlayerStatsTable({ rows, combined = false, highlight, period }: { rows: PlayerStatRow[]; combined?: boolean; highlight?: string | null; period?:{from:string;to:string} }) {
  const {username}=useAuth()
  const showBar=!!period&&!!username
  const {data,loading,error,refetch}=useApi<{games:Game[]}>(showBar?'/api/games/analytics':'')
  const ratings=useMemo(()=>{
    if(!data||!period||!showBar)return new Map<string,number>()
    const history=rate(data.games.filter(g=>g.day<=period.to))
    return new Map(barScores([...history].map(([name,xs])=>({name,xs:xs.filter(x=>x.g.day>=period.from)}))).map(r=>[r.name,r.score]))
  },[data,period?.from,period?.to,showBar])
  const [active,setActive]=useState<Column|null>(null)
  const helpId=useId()
  const columns=(Object.keys(meanings) as Column[]).filter(k=>(showBar||k!=='BAR')&&(combined||!['AvgF','AvgA'].includes(k)))
  return <>
    <div className="no-print" style={{maxWidth:740,margin:'10px auto',fontSize:14,lineHeight:1.5}}>
      {showBar&&error&&<button type="button" className="btn btn-secondary" onClick={refetch}>Retry loading BAR</button>}
      <div id={helpId} aria-live="polite" style={{padding:'8px 12px',borderRadius:8,background:'#eff6f4',color:'#173c39'}}>
        {active?<><b>{active}</b> — {meanings[active]} <button type="button" onClick={()=>setActive(null)} style={{textDecoration:'underline',cursor:'pointer',color:'inherit',background:'transparent',border:0,padding:6}}>Close explanation</button></>:'Tap a column heading to see what it means.'}
      </div>
    </div>
    <div className="report-scroll">
      <table className="report-table report-stats">
        <thead>
          <tr>
            {columns.map(k=><th scope="col" key={k} style={{padding:'0 4px',background:active===k?'#086456':undefined}}>
              <button type="button" aria-controls={helpId} aria-expanded={active===k}
                onClick={()=>setActive(active===k?null:k)}
                style={{minWidth:32,minHeight:42,font:'inherit',color:'inherit',border:0,padding:0,background:'transparent',cursor:'pointer',textDecoration:'underline dotted',textUnderlineOffset:4}}>{k}</button>
            </th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.player} className={r.player === highlight ? 'row-me' : undefined}>
              <th scope="row">{displayName(r.player)}</th>
              <td>{r.w}-{r.l}</td>
              <td>{r.winPct}%</td>
              {showBar&&<td style={{fontWeight:700}}>{loading?'…':error?'N/A':ratings.get(r.player)?.toFixed(1)??'—'}</td>}
              <td>{r.pf}</td>{combined && <td>{r.avgF.toFixed(1)}</td>}
              <td>{r.pa}</td>{combined && <td>{r.avgA.toFixed(1)}</td>}
              <td>{signed(r.diff)}</td>
              <td>{r.srvPct}%</td>
              <td>{r.rcvPct}%</td>
              <td>{r.streak}</td>
              <td>{r.avgMgn.toFixed(1)}</td>
              <td>{r.closeW}-{r.closeL}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>
}
