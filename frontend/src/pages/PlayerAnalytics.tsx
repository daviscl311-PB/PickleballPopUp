import {startLabels,type StartKey} from '../types'
import {BarTrends,BarProfile,useTrendScroll} from './BarTrends'
import {barHistory} from './barHistory'
import {performance,carryWinners} from './bpr'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {ChevronRight, X, SlidersHorizontal} from 'lucide-react'
import {useAuth} from '../context/AuthContext'
import {useApi} from '../hooks/useApi'
import {awardWinners,close,group,pct,percent,phases,rate,shift,signed,splits,stats,valid,type Entry,type Game,type RecordRow} from './analytics'
import './analytics.css'

const tabs=['Profile','Partners','Opponents','Compare','Trends','Awards']
const empty:Entry[]=[]
const fmt=(d:string)=>new Date(d+'T12:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
type Open=(title:string,xs:Entry[])=>void
function Games({title,xs,done}:{title:string;xs:Entry[];done:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [limit,more]=useState(25)
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[])
  const r=stats(xs)
  return <dialog className="pa-dialog" ref={dialog} aria-label={title} onCancel={done}>
    <header><div><strong>{title}</strong><small>{r.record} · {percent(r.win)} wins · newest first</small></div>
      <button onClick={done} aria-label="Close game history"><X/></button></header>
    {xs.slice(-limit).reverse().map(x=><Link key={x.g.gid+'-'+x.g.n} to={'/history/'+x.g.gid}>
      <div><small>{fmt(x.g.day)} · Game {x.g.n}</small><b>{x.forTeam.join(' & ')}</b><small>vs. {x.against.join(' & ')}</small></div>
      <strong className={x.win?'pos':'neg'}>{x.win?'W':'L'} {x.pf}–{x.pa}</strong><ChevronRight size={15}/></Link>)}
    {limit<xs.length&&<button className="btn btn-secondary" onClick={()=>more(limit+25)}>Show more games</button>}
  </dialog>
}
function Line({title,detail,xs,open,score}:{title:string;detail?:string;xs:Entry[];open:Open;score?:string}){
  const r=stats(xs)
  return <button className="pa-line" disabled={!xs.length} onClick={()=>open(title,xs)}>
    <span><b>{title}</b><small>{detail||(!r.n?'No games':r.record+' · '+r.n+' games')}</small></span>
    <strong>{score??percent(r.win)}</strong><ChevronRight size={16}/></button>
}
function Picker({label,value,options,set}:{label:string;value:string;options:string[];set:(x:string)=>void}){
  return <label>{label}<select className="settings-input" value={value} onChange={e=>set(e.target.value)}>{options.map(n=><option key={n}>{n}</option>)}</select></label>
}
function RecordCard({title,xs,open}:{title:string;xs:Entry[];open:Open}){
  const r=stats(xs)
  return <button className="pa-score" onClick={()=>open(title,xs)} disabled={!xs.length}>
    <span className="pa-top"><b>{title}</b><span>{r.n} games ›</span></span>
    <span className="pa-numbers"><span><strong>{r.record}</strong>Wins – losses</span><span><strong>{percent(r.win)}</strong>Win rate</span><span><strong>{signed(r.margin)}</strong>Avg margin</span></span>
    <span className="pa-track"><i style={{width:(r.win||0)+'%'}}/></span>
    <span className="pa-top"><span>{r.pf} scored · {r.pa} allowed</span><span>Streak {r.streak}</span></span>
  </button>
}
type MapRows=Map<string,RecordRow[]>
function Matrix({people,lookup,partners,open,min,chemMin}:{people:string[];lookup:MapRows;partners:boolean;open:Open;min:number;chemMin:number}){
  const [metric,set]=useState('Win %')
  const metrics=['Win %','Games','Avg margin',partners?'Chemistry':'Above expected']
  const limit=metric==='Chemistry'?chemMin:min
  return <section className="pa-box" id="pa-map">
    <h2>{partners?'Partnership':'Opponent'} heat map</h2>
    <Picker label="Show" value={metric} options={metrics} set={set}/>
    <small>Read across from the row player. Swipe across and tap any result. * Below {limit} games. Green is higher, rust is lower.</small>
    <div className="pa-gridscroll" tabIndex={0}><table><thead><tr><th>Player</th>{people.map(n=><th key={n}>{n}</th>)}</tr></thead>
      <tbody>{people.map(n=><tr key={n}><th scope="row">{n}</th>{people.map(m=>{
        const r=lookup.get(n)?.find(x=>x.name===m)
        if(!r)return <td key={m}>—</td>
        const v=metric==='Win %'?r.win:metric==='Games'?r.n:metric==='Avg margin'?r.margin:metric==='Chemistry'?r.chem:r.gap
        const heat=metric==='Win %'?(v-50)/35:metric==='Games'?v/35:metric==='Avg margin'?v/5:v/20
        const label=n+(partners?' with ':' vs ')+m
        return <td key={m}><button aria-label={label+' · '+metric+' '+v.toFixed(1)+' · '+r.n+' games'} onClick={()=>open(label,r.xs)}
          style={{background:'rgba('+(heat>=0?'44,152,95,':'208,96,46,')+(r.n<limit&&metric!=='Games'?.06:Math.min(.48,.07+.41*Math.abs(heat)))+')'}}>
          {metric==='Win %'?Math.round(v)+'%':metric==='Games'?v:signed(v)}{r.n<limit&&metric!=='Games'?'*':''}
        </button></td>
      })}</tr>)}</tbody></table></div>
    {metric==='Chemistry'&&<small>Adjusted difference from expected win rate, in percentage points.</small>}
  </section>
}
function Matchups({rows,partners,min,chemMin,open,person}:{rows:RecordRow[];partners:boolean;min:number;chemMin:number;open:Open;person:string}){
  const [sort,set]=useState('Games'),[ascending,reverse]=useState(false),[all,show]=useState(true)
  const field=partners?'Chemistry':'Above expected'
  const metrics:Record<string,keyof Pick<RecordRow,'n'|'win'|'w'|'margin'|'chem'|'gap'|'expected'>>={'Games':'n','Win %':'win','Wins':'w','Avg margin':'margin','Expected %':'expected',[field]:partners?'chem':'gap'}
  const floor=sort==='Chemistry'?chemMin:min
  const key=metrics[sort]
  const list=rows.filter(x=>all||x.n>=floor).sort((a,b)=>(ascending?1:-1)*(a[key]-b[key])||b.n-a.n||a.name.localeCompare(b.name))
  return <section className="pa-box">
    <div className="pa-top"><h2>{person} {partners?'with':'against'} others</h2>
      <button className="pa-more" style={{flexShrink:0}} onClick={()=>document.getElementById('pa-map')?.scrollIntoView()}>Heat map ↓</button></div>
    <div className="pa-pair"><Picker label="Sort by" value={sort} options={Object.keys(metrics)} set={set}/>
      <Picker label="Order" value={ascending?'Lowest first':'Highest first'} options={['Highest first','Lowest first']} set={v=>reverse(v==='Lowest first')}/></div>
    <label className="pa-check"><input type="checkbox" checked={all} onChange={e=>show(e.target.checked)}/>Include fewer than {floor} games</label>
    <small>Tap for scores. * Below the ranking minimum. {partners?'Chemistry minimum: '+chemMin+' games.':'Each opposing player counts once per meeting.'}</small>
    <div className="pa-table"><div><b>Name</b><b>W–L</b><b>Win %</b><b>Margin</b></div>
      {list.map(r=><button key={r.name} onClick={()=>open(person+(partners?' with ':' vs ')+r.name,r.xs)}>
        <b>{r.name}{r.n<floor?' *':''}</b><span>{r.record}</span><b>{percent(r.win)}</b><span>{signed(r.margin)}</span>
        <small>{r.n} games · Expected {percent(r.expected)} · {partners?'Chemistry '+signed(r.chem)+(r.n<chemMin?'*':''):'Gap '+signed(r.gap)} pts</small>
      </button>)}
    </div>
    {!list.length&&<p>No matchups meet this minimum. Include small samples or widen the date range.</p>}
  </section>
}
function Compare({xs,person,people,open,minimum,individual}:{xs:Entry[];person:string;people:string[];open:Open;minimum:number;individual:number}){
  const [mode,change]=useState('Players'),[rival,setRival]=useState(''),[mate,setMate]=useState(''),[other,setOther]=useState('')
  const teams=mode==='Teams'
  const except=(...names:string[])=>people.filter(p=>p!==person&&!names.includes(p))
  const choose=(n:string,pool:string[])=>pool.includes(n)?n:pool[0]||''
  const b=choose(rival,except()),a=choose(mate,except(b)),c=choose(other,except(b,a))
  const games=xs.filter(x=>x.against.includes(b)&&(!teams||(x.mate===a&&x.against.includes(c))))
  const title=teams?person+' & '+a+' vs '+b+' & '+c:person+' vs '+b
  const r=stats(games)
  const best=[...games].sort((x,y)=>Math.abs(y.pf-y.pa)-Math.abs(x.pf-x.pa))[0]
  const last=games[games.length-1]
  return <section className="pa-box">
    <h2>Head-to-head</h2>
    <div className="pa-pair"><Picker label="Compare" value={mode} options={['Players','Teams']} set={change}/><Picker label="Opponent" value={b} options={except()} set={setRival}/></div>
    {teams&&<div className="pa-pair"><Picker label={person+'’s partner'} value={a} options={except(b)} set={setMate}/><Picker label={b+'’s partner'} value={c} options={except(b,a)} set={setOther}/></div>}
    {!games.length?<p>No meetings in these dates. Try another combination.</p>:<>
      <RecordCard title={title} xs={games} open={open}/>
      <small>From {person}’s side. {r.n<(teams?minimum:individual)?'Small sample · below '+(teams?minimum:individual)+' meetings.':''}</small>
      <div className="pa-pair"><div><small>Points per game</small><b>{(r.pf/r.n).toFixed(1)} vs {(r.pa/r.n).toFixed(1)}</b></div><div><small>Shutouts</small><b>{r.shut} vs {games.filter(x=>!x.pf).length}</b></div></div>
      <Line title="Last 10 meetings" xs={games.slice(-10)} open={open}/>
      <Line title="Close meetings" xs={games.filter(close)} open={open}/>
      <Line title="Biggest margin" detail={fmt(best.g.day)} xs={[best]} score={best.pf+'–'+best.pa} open={open}/>
      <Line title="Latest game" detail={fmt(last.g.day)} xs={[last]} score={last.pf+'–'+last.pa} open={open}/>
    </>}
  </section>
}
function TrendChart({xs,open}:{xs:Entry[];open:Open}){
  const [window,setWindow]=useState('20')
  const size=+window
  const values=xs.slice(size-1).map((_,i)=>pct(xs.slice(i,i+size)))
  const [point,setPoint]=useState(-1)
  const i=point<0||point>=values.length?values.length-1:point
  const scroll=useTrendScroll(i,values.length)
  const span=Math.max(264,(values.length-1)*44)
  const x=(index:number)=>values.length===1?span/2:span*index/(values.length-1)
  const path=values.map((v,k)=>x(k)+','+(100-v)).join(' ')
  return <section className="pa-box">
    <div className="pa-top"><h2>Rolling win rate</h2><Picker label="Games" value={window} options={['20','50']} set={v=>{setPoint(-1);setWindow(v)}}/></div>
    {i<0?<p>Needs {size} games. Expand your dates to see the chart.</p>:<>
      <strong>{percent(values[i])} · {fmt(xs[i+size-1].g.day)}</strong>
      <div ref={scroll} style={{minWidth:0,overflowX:'auto'}}>
      <svg viewBox={`-25 -28 ${span+50} 140`} style={{display:'block',minWidth:span+50}} width="100%" role="img" aria-label={'Win percentage over the last '+size+' games, on a 0 to 100 percent scale'}>
        {[0,25,50,75,100].map(y=><path key={y} d={'M0 '+y+'H'+span} stroke={y===50?'#8e9b8d':'#e1e5da'} strokeDasharray={y===50?'3 2':''}/>)}
        <polyline points={path} stroke="#166349" strokeWidth="2" fill="none" strokeLinejoin="round"/>
        {values.map((v,k)=><g key={k} onClick={()=>setPoint(k)} style={{cursor:'pointer'}}>
          <circle cx={x(k)} cy={100-v} r={k===i?4:2.5} fill={k===i?'#a8be2e':'#166349'} stroke="#19392e"/>
          <text x={x(k)} y={90-v} textAnchor="middle" fontWeight="700" fontSize="12" fill="#103c36" stroke="white" strokeWidth="4" paintOrder="stroke">{percent(v)}</text>
        </g>)}
      </svg></div>
      <small>0–100% · dashed line at 50%. Swipe the chart or drag the slider to inspect a window.</small>
      {values.length>1&&<input type="range" min={0} max={values.length-1} value={i} aria-label="Rolling window" onChange={e=>setPoint(+e.target.value)}/>}
      <Line title={'Games '+(i+1)+'–'+(i+size)} xs={xs.slice(i,i+size)} open={open}/>
    </>}
  </section>
}
function Trends({xs,open,minimum}:{xs:Entry[];open:Open;minimum:number}){
  const {first,last,delta}=phases(xs)
  const days=group(xs,x=>weekdays[new Date(x.g.day+'T12:00Z').getUTCDay()])
  return <>
    <TrendChart xs={xs} open={open}/>
    <section className="pa-box"><h2>Recent form</h2>
      {xs.length<minimum&&<small>Below {minimum} games · early results only</small>}
      {[10,30,90].map(n=><Line key={n} title={xs.length<n?'Available '+xs.length+' of '+n:'Last '+n} xs={xs.slice(-n)} open={open}/>)}
      <Line title="Full range" xs={xs} open={open}/>
      <Line title="After a loss" xs={xs.filter(x=>x.afterLoss)} open={open}/>
      <Line title="After changing partners" xs={xs.filter(x=>x.change)} open={open}/>
      <Line title="Against higher-rated teams" xs={xs.filter(x=>x.expected<.5)} open={open}/>
      <Line title="Serving first · Team 1" xs={xs.filter(x=>x.serve)} open={open}/>
      <Line title="Receiving first · Team 2" xs={xs.filter(x=>!x.serve)} open={open}/>
    </section>
    <section className="pa-box"><h2>Session endurance</h2>
      <small>First and last three of your own games in sessions with at least six appearances. This measures performance changes, not physical fatigue.</small>
      <Line title="First three" xs={first} open={open}/><Line title="Last three" xs={last} open={open}/>
      {!!last.length&&<b>Late change · {signed(delta)} percentage points</b>}
      <details><summary>By game number</summary>{[...group(xs,x=>String(x.slot))].sort(([a],[b])=>+a-+b).map(([k,v])=><Line key={k} title={'Game '+k} xs={v} open={open}/>)}</details>
    </section>
    <section className="pa-box"><h2>Day of week</h2>{[1,2,3,4,5,6,0].map(i=>days.has(weekdays[i])&&<Line key={i} title={weekdays[i]} xs={days.get(weekdays[i])!} open={open}/>)}</section>
  </>
}
type Limits={player:number;match:number;chem:number;team:number;trend:number}
const defaults:Limits={player:20,match:10,chem:15,team:3,trend:20}
const labels:Record<keyof Limits,string>={player:'Player ratings',match:'Partners & opponents',chem:'Chemistry',team:'Exact teams',trend:'Trends'}
function Awards({rankings,pairs,vs,limits,open,person}:{rankings:RecordRow[];pairs:RecordRow[];vs:RecordRow[];limits:Limits;open:Open;person:string}){
  const qualified=rankings.filter(r=>r.n>=limits.player)
  const trends=rankings.filter(r=>r.n>=limits.trend)
  const chem=pairs.filter(x=>x.n>=limits.chem)
  const rivals=vs.filter(x=>x.n>=limits.match)
  const carries=carryWinners(performance(rankings),limits.player)
  const endurance=trends.filter(r=>phases(r.xs).first.length>=6)
  const projected=(r:RecordRow)=>r.record+' ('+percent(r.win)+') vs. '+percent(r.expected)+' expected'
  const replacement=(r:RecordRow)=>r.record+' ('+percent(r.win)+') vs. '+percent(100*r.xs.reduce((a,x)=>a+x.expectedMate,0)/r.n)+' projected with a 1500-rated substitute'
  const ratingChange=(r:RecordRow)=>'Rating went from '+r.xs[0].before.toFixed(1)+' to '+r.rating.toFixed(1)+' over '+r.n+' games'
  const split=(r:RecordRow)=>{
    const {first,last}=phases(r.xs)
    return percent(pct(first))+' early vs. '+percent(pct(last))+' late across '+first.length/3+' sessions'
  }
  const descriptions:Record<string,[string,(r:RecordRow)=>string]>={
    'Power Couple':['Highest win rate as partners',r=>r.record+' together in '+r.n+' games'],
    'Best Chemistry':['Pair that beat its projected win rate by the most after adjusting for sample size',projected],
    'Toxic Relationship':['Pair that fell furthest below its projected win rate after adjusting for sample size',projected],
    'The Backpack':['Biggest gain over a substitute’s projected win rate, adjusted for sample size',replacement],
    'The Anchor':['Biggest drop below a substitute’s projected win rate, adjusted for sample size',replacement],
    'The Boogeyman':['Opponent who held '+person+' furthest below expectations',r=>person+' went '+projected(r)],
    'The Rabbit':['Opponent against whom '+person+' beat expectations by the most',r=>person+' went '+projected(r)],
    'Ice in the Veins':['Highest win rate in games decided by 3 points or fewer',r=>r.record+' in '+r.n+' close games'],
    'Pickle Merchant':['Most wins without giving up a point',r=>r.shut+' of '+r.w+' wins were shutouts'],
    'Most Pickled':['Most losses without scoring a point',r=>r.pickled+' of '+r.l+' losses '+(r.pickled===1?'was a shutout':'were shutouts')],
    'Fastest Rising':['Largest rating gain in the selected period',ratingChange],
    'The Recession':['Largest rating loss in the selected period',ratingChange],
    'Energizer Bunny':['Biggest win rate increase from the first 3 games to the last 3',split],
    'Out of Gas':['Biggest win rate drop from the first 3 games to the last 3',split]
  }
  function award(title:string,rows:RecordRow[],score:(r:RecordRow)=>number,format:(n:number)=>string,low=false){
    const winners=awardWinners(rows,score,low)
    const [meaning,why]=descriptions[title]
    const label=<span><b>{title}</b> - {meaning}</span>
    if(!winners.length)return <div className="pa-line"><span>{label}<small>No qualifying result yet</small></span></div>
    return <div role="group" aria-label={title}>
      {label}{winners.length>1&&<small>{winners.length}-way tie</small>}
      {winners.map(row=><button key={row.name} className="pa-line" onClick={()=>open(row.name,row.xs)}>
        <span><b>{row.name} · {format(score(row))}</b><small>{why(row)}</small></span>
        <ChevronRight size={16} style={{flexShrink:0}}/>
      </button>)}
    </div>
  }
  const pts=(n:number)=>signed(n)+' pts'
  const lift=qualified.filter(r=>r.n>=limits.chem)
  return <>
    <section className="pa-box"><h2>Partnership awards</h2>
      {award('Power Couple',pairs.filter(x=>x.n>=limits.match),r=>r.win,percent)}
      {award('Best Chemistry',chem.filter(x=>x.chem>0),r=>r.chem,pts)}
      {award('Toxic Relationship',chem.filter(x=>x.chem<0),r=>r.chem,pts,true)}
      {award('The Backpack',lift.filter(r=>r.lift>0),r=>r.lift,pts)}
      {award('The Anchor',lift.filter(r=>r.lift<0),r=>r.lift,pts,true)}
      <small>Backpack and Anchor compare results with the same partners and opponents but a 1500-rated replacement. Estimates include individual skill.</small>
    </section>
    <section className="pa-box"><h2>{person}’s rivalries</h2>
      {award('The Boogeyman',rivals.filter(x=>x.gap<0),x=>x.gap,pts,true)}
      {award('The Rabbit',rivals.filter(x=>x.gap>0),x=>x.gap,pts)}
      <small>Points above or below expected win rate against each opponent.</small>
    </section>
    <section className="pa-box"><h2>Individual awards</h2>
      <div><b>The Carry</b> - Biggest win rate gain over an average player with the same partners and opponents across the selected dates. Minimum {limits.player} games.
        {!carries.length&&<small>No qualifying gain yet</small>}
        {carries.map(r=><Line key={r.name} title={r.name} detail={percent(100*r.win)+' won vs. '+percent(100*r.expected)+' expected'} score={'+'+r.carry+' pts'} xs={r.xs} open={open}/>)}
      </div>
      {award('Ice in the Veins',qualified.map(r=>({name:r.name,...stats(r.xs.filter(close))})).filter(r=>r.n>=limits.match),r=>r.win,percent)}
      {award('Pickle Merchant',qualified.filter(r=>r.shut),r=>r.shut,n=>n+(n===1?' shutout':' shutouts'))}
      {award('Most Pickled',qualified.filter(r=>r.pickled).map(r=>({...r,xs:r.xs.filter(x=>x.pf===0&&x.pa>0)})),r=>r.pickled,n=>n+(n===1?' shutout loss':' shutout losses'))}
      {award('Fastest Rising',trends.filter(r=>r.gain>0),r=>r.gain,signed)}
      {award('The Recession',trends.filter(r=>r.gain<0),r=>r.gain,signed,true)}
      {award('Energizer Bunny',endurance.filter(r=>phases(r.xs).delta>0),r=>phases(r.xs).delta,pts)}
      {award('Out of Gas',endurance.filter(r=>phases(r.xs).delta<0),r=>phases(r.xs).delta,pts,true)}
      <small>Rating changes use the selected dates. Endurance compares early and late win rates over at least two qualifying sessions. Tied winners share the award. Tap a name for game history.</small>
    </section>
  </>
}
function StartProfile({xs,person,open}:{xs:Entry[];person:string;open:Open}){
  const groups=new Map<StartKey,Entry[]>()
  let tracked=0
  for(const x of xs){
    const p=x.g.starts?.find(s=>s.player===person)
    if(!p)continue
    tracked++
    for(const k of [p.role,p.side,p.box]){
      if(!groups.has(k))groups.set(k,[])
      groups.get(k)!.push(x)
    }
  }
  function cell(k:StartKey,box=false){
    const list=groups.get(k)||empty,r=stats(list)
    const title=startLabels[k]
    const detail=r.n?r.n+(r.n===1?' game':' games')+' · '+r.record+' · '+signed(r.margin)+' avg':'No starts'
    if(!box)return <Line key={k} title={title} detail={detail} xs={list} open={open}/>
    return <button disabled={!r.n} style={{padding:'10px 4px',background:k.startsWith('far')?'#e0eff5':'#e5f2e6'}}
      onClick={()=>open(title+' · Camera view',list)}>
      <b>{title}</b><strong style={{display:'block',fontSize:22}}>{percent(r.win)}</strong>
      <small>{detail}</small>
    </button>
  }
  return <section className="pa-box">
    <h2>First server & starting positions</h2>
    <small>{tracked} of {xs.length} games with confirmed starts. {tracked?'Tap for scores. Each record shows wins, losses and average point differential.':'Tap Confirm positions during a game to start tracking.'}</small>
    {tracked>0&&<>
      {cell('first')}{cell('partner')}{cell('receiving')}
      {cell('left')}{cell('right')}
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:2,background:'white',borderRadius:10,overflow:'hidden'}}>
        {cell('farLeft',true)}{cell('farRight',true)}
        <div style={{gridColumn:'1 / -1',textAlign:'center',background:'#163b35',color:'white',fontSize:12,letterSpacing:2}}>NET</div>
        {cell('nearLeft',true)}{cell('nearRight',true)}
      </div>
      <small>The diagram shows the camera view at the start. Facing the net, a far-side player’s left is the camera’s right.</small>
    </>}
  </section>
}

function Dashboard({games,today}:{games:Game[];today:string}){
  const {username}=useAuth()
  const [selected,pick]=useState(username||'')
  const [tab,setTab]=useState(tabs[0]),[range,choose]=useState('All time')
  const top=useRef<HTMLDivElement>(null)
  function go(name:string){
    setTab(name)
    requestAnimationFrame(()=>top.current?.scrollIntoView({block:'start'}))
  }
  const [start,from]=useState(games[0]?.day||today),[end,to]=useState(today)
  const [limits,update]=useState(defaults)
  const [modal,display]=useState<{title:string;xs:Entry[]}|null>(null)
  const open:Open=(title,xs)=>display({title,xs})
  const full=useMemo(()=>rate(games),[games])
  const lower=range==='Custom'?start:range==='This month'?today.slice(0,8)+'01':range==='All time'?'':shift(today,1-parseInt(range))
  const upper=range==='Custom'?end:today
  const inside=(g:Game)=>g.day>=lower&&g.day<=upper
  const {roster,rankings,partners,opponents,pairs,count,skipped}=useMemo(()=>{
    const roster=new Map<string,Entry[]>(),partners:MapRows=new Map(),opponents:MapRows=new Map()
    const pairs:RecordRow[]=[],rankings:RecordRow[]=[]
    for(const [name,list] of full){
      const filtered=list.filter(x=>inside(x.g))
      if(!filtered.length)continue
      roster.set(name,filtered)
      const ps=splits(filtered,true)
      partners.set(name,ps);opponents.set(name,splits(filtered,false))
      rankings.push({name,...stats(filtered)})
      for(const p of ps)if(name<p.name)pairs.push({...p,name:name+' & '+p.name})
    }
    const subset=games.filter(inside),count=subset.filter(valid).length
    return {roster,rankings,partners,opponents,pairs,count,skipped:subset.length-count}
  },[full,lower,upper,games])
  const people=[...roster.keys()].sort((a,b)=>a.localeCompare(b))
  const person=people.find(p=>p.toLowerCase()===selected.toLowerCase())||people[0]||''
  const xs=roster.get(person)||empty,r=stats(xs),ps=partners.get(person)||[],vs=opponents.get(person)||[]
  const barData=useMemo(()=>barHistory(games,lower,upper,person),[games,lower,upper,person])
  const withPartner=tab==='Partners'
  const matchRows=withPartner?ps:vs
  const qualified=rankings.filter(x=>x.n>=limits.player).sort((a,b)=>b.rating-a.rating)
  function highlight(title:string,rows:RecordRow[],kind:'most'|'best'|'low'|'chem'){
    const min=kind==='most'?1:kind==='chem'?limits.chem:limits.match
    const score=(x:RecordRow)=>kind==='most'?x.n:kind==='chem'?x.chem:kind==='best'?x.win:-x.win
    const list=rows.filter(x=>x.n>=min).sort((a,b)=>score(b)-score(a)||b.n-a.n||b.margin-a.margin)
    const best=list[0]
    if(!best)return <div className="pa-line"><span>{title}<small>Needs {min} games per matchup</small></span></div>
    const tied=list.filter(x=>score(x)===score(best)).length
    return <Line title={title} detail={best.name+' · '+best.record+(tied>1?' · '+tied+' tied':'')} xs={best.xs} open={(_,v)=>open(person+(rows===ps?' with ':' vs ')+best.name,v)}
      score={kind==='most'?best.n+' games':kind==='chem'?signed(best.chem)+' pts':percent(best.win)}/>
  }
  return <div ref={top} className="pa">
    <div className="pa-top"><h1 className="page-title">BARnalytics</h1><Link to="/history">Results ›</Link></div>
    <div style={{marginBottom:16}}><a className="btn btn-secondary" href="https://barn-court-cam.feynylon16.chatgpt.site/?role=vision&tab=analytics&event=22">Third shots · Targeting · Pace ↗</a> <small>Private replay review · Dec 31</small></div>
    <div className="pa-pair">
      <Picker label="Player" value={person} options={people} set={pick}/>
      <Picker label="Date range" value={range} options={['All time','This month','7 days','30 days','90 days','365 days','Custom']} set={choose}/>
    </div>
    {range==='Custom'&&<div className="pa-pair">
      <label>From<input className="settings-input" type="date" value={start} onChange={e=>from(e.target.value)}/></label>
      <label>Through<input className="settings-input" type="date" value={end} onChange={e=>to(e.target.value)}/></label>
    </div>}
    <details className="pa-settings"><summary><SlidersHorizontal size={16}/> {count} doubles games · {people.length} players · Filters</summary>
      <div className="pa-pair">{(Object.keys(labels) as (keyof Limits)[]).map(k=><label key={k}>{labels[k]} · min
        <select className="settings-input" value={limits[k]} onChange={e=>update({...limits,[k]:+e.target.value})}>{[1,3,5,10,15,20,25,30,50,100].map(n=><option key={n}>{n}</option>)}</select></label>)}
        <button className="btn btn-secondary" onClick={()=>update(defaults)}>Reset minimums</button></div>
      <small>Minimums affect rankings and awards. Individual records stay available. Dates follow Central time.</small>
    </details>
    {!!skipped&&<small>{skipped} other results excluded. Analytics requires four distinct players, two per team, and a completed non-tied score.</small>}
    <nav className="pa-tabs" aria-label="Analytics sections">{tabs.map(t=><button key={t} aria-pressed={t===tab} onClick={()=>go(t)}>{t}</button>)}</nav>
    {!people.length?<section className="pa-box">{lower>upper?'Choose a start date before the end date.':'No qualifying doubles games. Try a wider date range.'}</section>:<>
    {tab==='Profile'&&<>
      <RecordCard title={person} xs={xs} open={open}/>
      <BarProfile data={barData} go={()=>go("Trends")}/>
      <StartProfile xs={xs} person={person} open={open}/>
      <div className="pa-columns"><section className="pa-box"><h2>Partners</h2>
        {highlight('Most frequent',ps,'most')}{highlight('Best win rate',ps,'best')}{highlight('Lowest win rate',ps,'low')}{highlight('Best chemistry',ps,'chem')}
        <button className="pa-more" onClick={()=>go('Partners')}>All partners & heat map →</button>
      </section>
      <section className="pa-box"><h2>Opponents</h2>
        {highlight('Most frequent',vs,'most')}{highlight('Best win rate against',vs,'best')}{highlight('Toughest opponent',vs,'low')}
        <button className="pa-more" onClick={()=>go('Opponents')}>All opponents & heat map →</button>
      </section></div>
      <section className="pa-box"><h2>Performance</h2>
        <div className="pa-metrics">{[['Elo rating',Math.round(r.rating)],['Opponent Elo',Math.round(r.sos)],['Best win streak',r.best],['Point differential',r.pf-r.pa],['Shutouts won',r.shut],['Expected win rate',percent(r.expected)]].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
        <Line title="Close games · within 3" xs={xs.filter(close)} open={open}/>
        <Line title="Last 10" xs={xs.slice(-10)} open={open}/>
        <button className="pa-more" onClick={()=>go('Trends')}>Explore performance trends →</button>
      </section>
    </>}
    {(withPartner||tab==='Opponents')&&<>
      <Matchups key={tab} rows={matchRows} partners={withPartner} min={limits.match} chemMin={limits.chem} open={open} person={person}/>
      <Matrix key={tab+' map'} people={[person,...people.filter(p=>p!==person)]} lookup={withPartner?partners:opponents} partners={withPartner} min={limits.match} chemMin={limits.chem} open={open}/>
      {withPartner&&<section className="pa-box"><h2>Group chemistry</h2><small>Actual vs expected wins · minimum {limits.chem} games</small>
        {!pairs.some(x=>x.n>=limits.chem)&&<p>Lower the chemistry minimum to see more pairs.</p>}
        {pairs.filter(x=>x.n>=limits.chem).sort((a,b)=>b.chem-a.chem).map(x=><Line key={x.name} title={x.name} xs={x.xs} detail={x.n+' games · '+percent(x.win)+' vs '+percent(x.expected)} score={signed(x.chem)+' pts'} open={open}/>)}</section>}
    </>}
    {tab==='Compare'&&<Compare key={person} person={person} xs={xs} people={people} open={open} minimum={limits.team} individual={limits.match}/>}
    {tab==='Trends'&&<>
      <BarTrends key={person+lower+upper} data={barData} name={person}/>
      <Trends key={person+lower+upper} xs={xs} minimum={limits.trend} open={open}/>
      <section className="pa-box"><h2>Group form</h2>
        <small>Win rate over each player’s last 10, 30 and 90 games in range. A dash means too few games. Tap for scores.</small>
        <div className="pa-table"><div><b>Player</b><b>10</b><b>30</b><b>90</b></div>
          {rankings.filter(x=>x.n>=limits.trend).sort((a,b)=>b.gain-a.gain).map(x=><button key={x.name} onClick={()=>open(x.name,x.xs)}>
            <b>{x.name}</b>{[10,30,90].map(n=><span key={n}>{x.n>=n?percent(pct(x.xs.slice(-n))):'—'}</span>)}
            <small>{x.record} · {percent(x.win)} overall · {signed(x.gain)} Elo</small>
          </button>)}
        </div>
        {!rankings.some(x=>x.n>=limits.trend)&&<p>Needs {limits.trend} games per player.</p>}
      </section>
      <section className="pa-box"><h2>Adjusted ratings</h2><small>End rating · change in range · average opposing rating. Minimum {limits.player} games.</small>
        {!qualified.length&&<p>No players meet this minimum.</p>}
        {qualified.map((x,i)=><Line key={x.name} title={(i+1)+'. '+x.name} detail={x.n+' games · '+signed(x.gain)+' change · '+Math.round(x.sos)+' opposition'} xs={x.xs} score={String(Math.round(x.rating))} open={open}/>)}</section>
    </>}
    {tab==='Awards'&&<Awards rankings={rankings} pairs={pairs} vs={vs} limits={limits} open={open} person={person}/>}
    </>}
    <details className="pa-box"><summary>How the numbers work</summary>
      <p>Every completed doubles game counts once per player, once per partnership and once against each opponent. Tap a record to inspect scores and open the session. Average margin is points scored minus points allowed per game.</p>
      <p>Most frequent uses every game. Best and toughest use win rates with at least {limits.match} meetings. Ties favor more games, then higher margin. Chemistry needs {limits.chem} games to rank.</p>
      <p>Doubles Elo starts at 1500. Each team uses the average of its two pregame ratings. Expected wins use the standard 400-point Elo scale. Each player gains 24 × (result minus expectation), with wins worth 1 and losses 0. Earlier games inform ratings even outside your date filter.</p>
      <p>Schedule strength averages opponents’ pregame team ratings. Chemistry takes actual minus expected win percentage and multiplies by games ÷ (games + 10) to temper small samples. A positive score means the team beat expectations. Partners, opponents and court assignments can affect the results.</p>
      <p>Session splits count only games the player appeared in. After a loss and partner changes reset each session. Team 1 is the recorded serving side. Trends and awards describe past results.</p>
    </details>
    {modal&&<Games {...modal} done={()=>display(null)}/>}
  </div>
}
export default function PlayerAnalytics(){
  const {data,error,loading,refetch}=useApi<{today:string;games:Game[]}>('/api/games/analytics')
  if(error)return <div role="alert">{error} <button className="btn btn-secondary" onClick={refetch}>Retry</button></div>
  if(loading||!data)return <p role="status">Loading BARnalytics…</p>
  return <Dashboard {...data}/>
}
