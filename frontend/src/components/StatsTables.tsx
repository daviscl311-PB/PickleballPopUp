import {useId,useMemo,useState} from 'react'
import {useApi} from '../hooks/useApi'
import {useAuth} from '../context/AuthContext'
import {type Game} from '../pages/analytics'
import {barExplanation,overallBar} from '../pages/overallBar'
import {startLabels,type StartKey} from '../types'
import type { PlayedGame, ReportGame, PlayerStatRow, ProjectionSummary } from '../types';

// Tables in the layout of the sponsor's monthly report: navy headers, close/blowout/shutout row colours, centred numbers.

export const displayName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const team = (names: string[]) => names.map(displayName).join(' & ');
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

// '10/1/26', as the report titles each session
export function shortDate(t: string): string {
  return new Date(t).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' });
}

export function GameResultsTable({ games, onEdit, durations }: { games: PlayedGame[]; durations: string[]; onEdit?: (game: ReportGame) => void }) {
  const showStatus = games.some(g => !g.counted);
  return (
    <div className="report-block">
      <style>{`
        .scorebook-games {width:100%;max-width:740px;table-layout:fixed;font-size:14px}
        .scorebook-games :is(td,th) {white-space:normal;overflow-wrap:anywhere;padding:8px 4px;line-height:1.35}
        .scorebook-games th:is(:first-child,:last-child) {width:15%}
        .scorebook-games th:nth-child(3) {width:17%}
        .scorebook-games small {display:block;font-weight:600;color:#475569}
        @media(max-width:540px){
          .scorebook-games {font-size:12px}
          .scorebook-games :is(td,th) {padding:6px 2px}
          .scorebook-games th:first-child {width:19%}
          .scorebook-games th:nth-child(3) {width:19%}
          .scorebook-games .report-edit {padding:5px}
        }
      `}</style>
      <table aria-label="Game results" className="report-table scorebook-games">
        <thead>
          <tr>{['Game','Served first','Score','Received first','Time'].map(label => <th key={label} scope="col">{label}</th>)}</tr>
        </thead>
        <tbody>
          {games.map((g, i) => (
            <tr key={g.sgid} className={g.kind ? 'row-' + g.kind : undefined}>
              <td>
                <strong>{g.n}</strong>
                {showStatus && <small>{g.counted ? 'Counted' : 'Not counted'}</small>}
                {onEdit && g.counted && <button className="report-edit no-print" onClick={() => onEdit(g)}
                  aria-label={'Correct score of game ' + g.n}>Edit</button>}
              </td>
              <td>{team(g.team1)}{g.projection&&<small>{g.projection.win}% projected{g.projection.win>50?' · Fav':''}</small>}{g.starts?.map(p=>p.role==='first'&&<small key={p.player}>First server · {displayName(p.player)}</small>)}</td>
              <td><strong>{g.s1 == null || g.s2 == null ? '—' : g.s1 + '–' + g.s2}</strong><ProjectionResult game={g}/></td>
              <td>{team(g.team2)}{g.projection&&<small>{100-g.projection.win}% projected{g.projection.win<50?' · Fav':''}</small>}</td>
              <td>{durations[i] || <span title="Untimed" aria-label="Untimed">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{fontSize:12,maxWidth:740,margin:'8px auto'}}>Met = favorite won. Upset = underdog won. Even = 50/50. Saved = odds frozen at game start; Est. = reconstructed from prior sessions. Limited = at least one player had fewer than 3 prior doubles games. Uncounted games are never included in the projection awards.</p>
      {games.some(g => g.kind) &&
      <table className="report-legend" aria-label="Row colours">
        <tbody>
          <tr><td className="swatch row-close" /><td>Close game (≤2 pts)</td></tr>
          <tr><td className="swatch row-blowout" /><td>Blowout (&gt;6 pts)</td></tr>
          <tr><td className="swatch row-shutout" /><td>Shutout (0 pts)</td></tr>
        </tbody>
      </table>}
    </div>
  );
}

function ProjectionResult({game:g}:{game:PlayedGame}){
  const p=g.projection;
  if(!p)return <small>—</small>;
  if(g.s1==null||g.s2==null||g.s1===g.s2)return <small>No result</small>;
  const result=p.win===50?'Even':(g.s1>g.s2)===(p.win>50)?'Met':'Upset';
  return <><small style={{marginTop:4,borderRadius:5,padding:'3px 2px',fontWeight:800,
    color:result==='Upset'?'#792d0d':result==='Met'?'#14583c':'#475569',
    background:result==='Upset'?'#ffdeb7':result==='Met'?'#dcefe0':'#e9edf2'}}>{result}</small>
    <small>{p.source==='saved'?'Saved':'Est.'}{p.limited?' · Limited':''}</small></>;
}

export function ProjectionStats({summary:s}:{summary?:ProjectionSummary}){
  const [sort,setSort]=useState<'upsets'|'above'|'favorite'|'name'>('upsets');
  if(!s)return null;
  const directional=s.met+s.upset, total=s.saved+s.estimated;
  const rows=[...s.players].sort((a,b)=>sort==='name'?a.player.localeCompare(b.player):sort==='above'?b.above-a.above:sort==='favorite'?b.favW-a.favW:b.dogW-a.dogW||b.above-a.above);
  return <section style={{maxWidth:740,margin:'24px auto',minWidth:0}} aria-label="Projection performance">
    <h2 className="report-heading">Projection performance</h2>
    <p style={{fontSize:13,marginBottom:10}}>Counted doubles games only. Pregame win odds use the same historical Elo model as the lineup, not daily BAR. No games from the same session enter its estimate.</p>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,125px),1fr))',gap:8}}>
      {[
        ['Met projection',s.met],['Upsets',s.upset],['Even odds',s.even],
        ['Favorite accuracy',directional?Math.round(100*s.met/directional)+'%':'—']
      ].map(([label,v])=><div key={label} style={{border:'1px solid var(--line)',borderRadius:10,padding:10,background:'var(--white)'}}>
        <div style={{fontSize:13}}>{label}</div><strong style={{fontSize:22}}>{v}</strong></div>)}
    </div>
    <p style={{fontSize:12,margin:'10px 0'}}>{s.saved} saved · {s.estimated} historical estimates · {s.limited} limited-history · {s.unavailable} without usable projection. No favorite is assigned at 50/50; those games are excluded from favorite accuracy.</p>
    {!total?<p>No counted doubles games with usable odds yet.</p>:<>
      <div style={{background:'var(--green-light)',color:'var(--green-dark)',borderRadius:12,padding:14,marginBottom:12,overflowWrap:'anywhere'}}>
        <strong>Upset King — most underdog wins</strong><p style={{margin:'6px 0 0'}}>{s.award?s.award.players.map(displayName).join(' & ')+' · '+s.award.count+' upset '+(s.award.count===1?'win':'wins'):'No upset wins in this period.'}</p>
        {s.award&&<small>Both winning players earn credit when their projected chance is below 50%. All ties share the award.</small>}
      </div>
      {!!s.biggest.length&&<details style={{marginBottom:14}}><summary style={{cursor:'pointer',fontWeight:700}}>Biggest upset{s.biggest.length>1?'s':''} · {s.biggest[0].odds}% win chance</summary>
        {s.biggest.map(g=><div key={g.sgid} style={{padding:'8px 0',fontSize:13,borderBottom:'1px solid var(--line)'}}>{g.n!=null?'Game '+g.n+' · ':''}{team(g.players)} def. {team(g.opponents)} {g.score} · {g.source==='saved'?'Saved':'Historical estimate'}{g.limited?' · Limited history':''} · <a href={'/history/'+g.gid}>Session</a></div>)}</details>}
      <label className="no-print" style={{display:'block',fontSize:13,marginBottom:8}}>Sort players <select className="settings-input" value={sort} onChange={e=>setSort(e.target.value as typeof sort)} style={{width:'auto',maxWidth:'100%',minHeight:42}}>
        <option value="upsets">Most upset wins</option><option value="above">Wins above expectation</option><option value="favorite">Most favorite wins</option><option value="name">Player name</option>
      </select></label>
      <div className="report-scroll"><table className="report-table" style={{fontSize:13,width:'100%',minWidth:490}} aria-label="Player projection statistics">
        <thead><tr>{['Player','Favorite W–L','Underdog W–L','Even W–L','Actual / Expected W','Wins +/−'].map(t=><th key={t} scope="col" style={{whiteSpace:'normal',padding:'8px 4px'}}>{t}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr key={r.player}><th scope="row" style={{fontWeight:650,textAlign:'left'}}>{displayName(r.player)}</th><td>{r.favW}–{r.favL}</td><td>{r.dogW}–{r.dogL}</td><td>{r.evenW}–{r.evenL}</td><td>{r.w} / {r.expected.toFixed(2)}</td><td>{r.above>0?'+':''}{r.above.toFixed(2)}</td></tr>)}</tbody>
      </table></div>
      <p style={{fontSize:12,marginTop:8}}>Expected wins = sum of each player's pregame win probabilities. Wins +/− = actual wins minus expected wins. Historical estimates can change if earlier scores are corrected; saved projections do not. These stats do not affect BAR.</p>
    </>}
  </section>;
}

function StartTable({rows,highlight}:{rows:PlayerStatRow[];highlight?:string|null}){
  const [key,select]=useState<StartKey>('first')
  const games=rows.reduce((n,r)=>n+(r.starts?.first?.n||0),0)
  const list=rows.map(r=>({name:r.player,s:r.starts?.[key]}))
    .sort((a,b)=>(b.s?.n||0)-(a.s?.n||0)||a.name.localeCompare(b.name))
  return <section style={{maxWidth:640,margin:'18px auto 10px'}}>
    <h2 className="report-heading">First server & starting positions</h2>
    {!games?<p>No confirmed starts. Tap Confirm positions during a game to track them.</p>:<>
      <p style={{fontSize:13}}>{games} counted {games===1?'game':'games'} with confirmed starting positions. First server means the player who opened the game. Srv% covers their whole team.</p>
      <label style={{display:'block',fontSize:13,margin:'10px 0'}}>Compare players by
        <select className="settings-input" value={key} onChange={e=>select(e.target.value as StartKey)}>
          {Object.entries(startLabels).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <table className="report-table" aria-label={startLabels[key]} style={{width:'100%',fontSize:13}}>
        <thead><tr>{['Player','Games','W–L','Win %','+/−'].map(v=><th scope="col" key={v} style={{padding:'7px 3px'}}>{v}</th>)}</tr></thead>
        <tbody>{list.map(({name,s})=><tr key={name} className={name===highlight?'row-me':''}>
          <th scope="row" style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{displayName(name)}</th>
          <td>{s?.n??0}</td><td>{s?s.w+'–'+(s.n-s.w):'—'}</td>
          <td>{s?+(100*s.w/s.n).toFixed(1)+'%':'—'}</td><td>{s?signed(s.diff):'—'}</td>
        </tr>)}</tbody>
      </table>
      <p style={{fontSize:12,marginTop:6}}>Near and far use the camera view. Left and right facing the net use the player’s perspective. +/− is total point differential.</p>
    </>}
  </section>
}

const meanings={
  Player:'The player whose results appear in this row.',
  'W-L':'Games won and lost during the selected period. For example, 6–3 means six wins and three losses.',
  'Win%':'Wins divided by games played, rounded to the nearest whole percent.',
  Rank:'Daily BAR rank. Tied scores share a rank. Three completed doubles games are required.',
  BAR:'BARn Adjusted Rating (0–100). This column averages your daily BAR over the selected dates. Each day with at least 3 completed doubles games counts equally. A dash means no qualifying days.\n\n50 means you met expectations. Above 50 means you did better than an average player would with your partner against the same opponents. Below 50 means you did worse.\n\n50% scoring margin — How much better or worse was the point difference than expected? A close loss can earn credit here.\n50% wins and losses — An upset win earns more credit. Losing as the favorite costs more.\n\nEach game’s expectations come from the other doubles games that day. Past ratings and game duration have no effect.',
  PF:'Points for. Total points scored by the player’s teams across all games.',
  AvgF:'Average points scored by the player’s team per game. Divide PF by games played.',
  PA:'Points against. Total points scored by opposing teams.',
  AvgA:'Average points allowed per game. Divide PA by games played.',
  '+/-':'Point differential. Points scored minus points allowed. A positive number means the player’s teams outscored their opponents overall.',
  'Srv%':'Win rate of the entire serving team (Team 1), including both the first server and partner. Shows 0% if there were no such games.',
  'Rcv%':'Percentage of games won when the player’s team received first (Team 2). Shows 0% if there were no such games.',
  Streak:'Consecutive wins or losses ending with the last game in this period. W3 means three straight wins. L2 means two straight losses.',
  AvgMgn:'Average size of the final score gap, whether the player won or lost. A win by 5 and a loss by 3 give an average margin of 4.',
  Close:'Wins and losses in games decided by three points or fewer.'
}
type Column=keyof typeof meanings
export function PlayerStatsTable({ rows, combined = false, highlight, period }: { rows: (PlayerStatRow & {bar?:number|null;barRank?:number|null})[]; combined?: boolean; highlight?: string | null; period?:{from:string;to:string} }) {
  const {username}=useAuth()
  const showBar=!!period&&!!username
  const {data,loading,error,refetch}=useApi<{games:Game[]}>(showBar?'/api/games/analytics':'')
  const ratings=useMemo(()=>{
    if(!data||!period||!showBar)return new Map<string,number>()
    return new Map(overallBar(data.games,period.from,period.to,0).map(r=>[r.name,r.score]))
  },[data,period?.from,period?.to,showBar])
  const [active,setActive]=useState<Column|null>(null)
  const helpId=useId()
  const recap=combined&&!period
  const [sort,setSort]=useState<{key:Column;asc:boolean}|null>(null)
  const ordered=recap?[...rows].sort((a,b)=>(a.barRank??Infinity)-(b.barRank??Infinity)):rows
  const values=(r:typeof rows[number])=>({
    Player:r.player,'W-L':r.w,'Win%':r.winPct,BAR:ratings.get(r.player),Rank:r.barRank,
    PF:r.pf,AvgF:r.avgF,PA:r.pa,AvgA:r.avgA,'+/-':r.diff,'Srv%':r.srvPct,'Rcv%':r.rcvPct,
    Streak:(r.streak.startsWith('L')?-1:1)*Number(r.streak.slice(1)),AvgMgn:r.avgMgn,Close:r.closeW
  })
  const sorted=sort&&period?[...rows].sort((a,b)=>{
    const k=sort.key,x=values(a)[k],y=values(b)[k]
    if(x==null||y==null)return Number(x==null)-Number(y==null)
    const cmp=typeof x==='string'?x.localeCompare(String(y)):x-Number(y)
    const tie=k==='W-L'?b.l-a.l:k==='Close'?b.closeL-a.closeL:0
    return (cmp||tie)*(sort.asc?1:-1)
  }):ordered
  const columns=(Object.keys(meanings) as Column[]).filter(k=>(recap||k!=='Rank')&&(showBar||recap||k!=='BAR')&&(combined||!['AvgF','AvgA'].includes(k)))
  return <>
    <div className="no-print" style={{maxWidth:740,margin:'10px auto',fontSize:14,lineHeight:1.5}}>
      {showBar&&error&&<button type="button" className="btn btn-secondary" onClick={refetch}>Retry loading BAR</button>}
      <div id={helpId} aria-live="polite" style={{whiteSpace:'pre-line',padding:'8px 12px',borderRadius:8,background:'#eff6f4',color:'#173c39'}}>
        {active?<><b>{active}</b> — {recap&&active==='BAR'?'Daily BARn Adjusted Rating. '+barExplanation+' A dash means fewer than three completed doubles games.':meanings[active]} <button type="button" onClick={()=>setActive(null)} style={{textDecoration:'underline',cursor:'pointer',color:'inherit',background:'transparent',border:0,padding:6}}>Close explanation</button></>:period?'Tap a heading to sort and see its meaning. Tap again to reverse. Records sort by wins, then fewer losses.':'Tap a column heading to see what it means.'}
      </div>
    </div>
    <div className="report-scroll">
      <table className="report-table report-stats">
        <thead>
          <tr>
            {columns.map(k=><th scope="col" key={k} aria-sort={sort?.key===k?(sort.asc?'ascending':'descending'):undefined} style={{padding:'0 4px',background:active===k?'#086456':undefined}}>
              <button type="button" aria-controls={helpId} aria-expanded={active===k}
                onClick={()=>{
                  setActive(!period&&active===k?null:k)
                  if(period)setSort({key:k,asc:sort?.key===k?!sort.asc:k==='Player'})
                }}
                style={{minWidth:32,minHeight:42,font:'inherit',color:'inherit',border:0,padding:0,background:'transparent',cursor:'pointer',textDecoration:'underline dotted',textUnderlineOffset:4}}>{k}{sort?.key===k?(sort.asc?' ↑':' ↓'):''}</button>
            </th>)}
          </tr>
        </thead>
        <tbody>
          {sorted.map(r => (
            <tr key={r.player} className={r.player === highlight ? 'row-me' : undefined}>
              <th scope="row">{displayName(r.player)}</th>
              <td>{r.w}-{r.l}</td>
              <td>{r.winPct}%</td>
              {recap&&<><td>{r.barRank?'#'+r.barRank:'—'}</td><td><b>{r.bar?.toFixed(1)??'—'}</b></td></>}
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
    {!recap&&rows.some(r=>r.starts)&&<StartTable rows={rows} highlight={highlight}/>}
  </>
}
