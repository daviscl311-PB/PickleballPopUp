import {BarBreakdown} from './BarBreakdown'
import {barExplanation} from './overallBar'
import {useState,useId,useLayoutEffect,useRef} from 'react'
import type {barHistory} from './barHistory'
import {Link} from 'react-router-dom'

// Start on the latest result and keep slider selections visible on narrow screens.
export function useTrendScroll(index:number,count:number){
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current
    if(!el||count<2)return
    const target=(el.scrollWidth-52)*index/(count-1)+26
    if(target<el.scrollLeft+26||target>el.scrollLeft+el.clientWidth-26)
      el.scrollLeft=target-el.clientWidth/2
  },[index,count])
  return ref
}

type History=ReturnType<typeof barHistory>
const val=(x:number|null)=>x==null?'—':x.toFixed(1)
const date=(s:string)=>new Date(s+'T12:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
const change=(x:number)=> (x>0?'+':'')+x.toFixed(1)
const note=barExplanation+' Your BAR averages qualifying days equally. Partner and opponent averages count each appearance using that player’s BAR on the day you met. Players with fewer than 3 games that day are skipped.'
function Empty(){return <section className="pa-box"><h2>Daily BAR</h2><p>Play at least three doubles games on one day to qualify. Try a wider date range.</p></section>}

export function BarProfile({data,go}:{data:History;go:()=>void}){
  if(!data)return <Empty/>
  const {days,score,partner,opponent,beaten,best,low}=data
  return <section className="pa-box">
    <div className="pa-top"><h2>BAR overview</h2><small>{days.length} qualifying {days.length===1?'day':'days'}</small></div>
    <div className="pa-metrics">{[['Avg BAR',score],['Best BAR',best],['Lowest BAR',low],['Avg partner BAR',partner],['Avg opponent BAR',opponent],['Avg BAR beaten',beaten]].map(([label,n])=><div key={String(label)}><small>{label}</small><b>{val(n as number|null)}</b></div>)}</div>
    <small>{note} “Avg BAR beaten” includes only opponents you defeated.</small>
    <button className="pa-more" onClick={go}>See daily BAR trends →</button>
  </section>
}

export function BarTrends({data,name}:{data:History;name:string}){
  const [index,setIndex]=useState(-1)
  const [compare,setCompare]=useState('Average')
  const id=useId().replace(/:/g,'')
  const scroll=useTrendScroll(index<0?(data?.days.length??0)-1:index,data?.days.length??0)
  if(!data)return <Empty/>
  const {days,score}=data,last=days.length-1,i=index<0?last:Math.min(last,index),d=days[i]
  const delta=days[last].score-days[0].score
  const values=days.map(v=>compare==='Partners'?v.partnerAvg:compare==='Opponents'?v.opponentAvg:score)
  const ceiling=Math.min(100,Math.max(40,Math.ceil((Math.max(data.best,...values.map(v=>v??0))+3)/20)*20))
  const span=Math.max(310,last*46),width=span+64,end=span+32
  const x=(k:number)=>last?32+span*k/last:width/2,y=(v:number)=>180-138*v/ceiling
  const path=days.map((v,k)=>(k?'L':'M')+x(k)+' '+y(v.score)).join(' ')
  const overlay=values.map((v,k)=>v==null?'':(k&&values[k-1]!=null?'L':'M')+x(k)+' '+y(v)).join(' ')
  const selectX=(el:SVGSVGElement,clientX:number)=>{
    const rect=el.getBoundingClientRect()
    setIndex(Math.max(0,Math.min(last,Math.round(((clientX-rect.left)/rect.width*width-32)*last/span))))
  }
  return <section className="pa-box">
    <div className="pa-top"><h2>Daily BAR</h2><strong>{days.length} {last?'days':'day'} · {val(score)} avg</strong></div>
    <div style={{borderRadius:14,background:'#103c36',color:'white',padding:'14px 12px'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:6}}>
        <b style={{fontSize:18}}>{name}</b>
        <span style={{color:'#def18d'}}>{last?change(delta)+' pts · first to latest':'First qualifying day'}</span>
      </div>
      <div ref={scroll} style={{overflowX:'auto',minWidth:0}}>
      <svg viewBox={`0 0 ${width} 207`} width="100%" style={{display:'block',minWidth:width,cursor:'crosshair',touchAction:'auto',userSelect:'none'}}
        role="img" aria-label={name+' daily BAR from '+date(days[0].date)+' to '+date(days[last].date)+'. Use the slider to inspect each day.'}
        onClick={e=>selectX(e.currentTarget,e.clientX)}
        onPointerDown={e=>{if(e.pointerType!=='mouse')return;e.currentTarget.setPointerCapture(e.pointerId);selectX(e.currentTarget,e.clientX)}}
        onPointerMove={e=>{if(e.pointerType==='mouse'&&e.buttons)selectX(e.currentTarget,e.clientX)}}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#b9ed79" stopOpacity=".47"/><stop offset="1" stopColor="#b9ed79" stopOpacity=".02"/></linearGradient></defs>
        {[0,1,2,3,4].map(k=><g key={k}><path d={'M32 '+y(k*ceiling/4)+'H'+end} stroke="#ffffff30"/><text x="23" y={y(k*ceiling/4)+4} fill="#d0e1da" fontSize="12" textAnchor="end">{k*ceiling/4}</text></g>)}
        {!!last&&<path d={path+'L'+end+' 180H32Z'} fill={'url(#'+id+')'}/>}
        <path d={compare==='Average'?'M32 '+y(score)+'H'+end:overlay} stroke="#ffbc79" strokeWidth="2" strokeDasharray="5 4" fill="none"/>
        {compare!=='Average'&&values.map((v,k)=>v!=null&&<circle key={k} cx={x(k)} cy={y(v)} r={2.6} fill="#ffbc79"/>)}
        <path d={path} fill="none" stroke="#d4f589" strokeWidth="3" strokeLinejoin="round"/>
        <path d={'M'+x(i)+' 12V180'} stroke="#ffffff99" strokeDasharray="3 3"/>
        {days.map((v,k)=><circle key={k} cx={x(k)} cy={y(v.score)} r={i===k?6:3.5} stroke="#103c36" strokeWidth="2" fill={i===k?'white':'#d4f589'}/>)}
        {days.map((v,k)=>{
          const other=compare==='Average'?null:values[k]
          const close=other!=null&&Math.abs(y(other)-y(v.score))<26
          const top=close?Math.min(y(v.score),y(other!)):y(v.score)
          return <g key={'labels'+k} textAnchor="middle" fontWeight="700" fontSize="13" stroke="#103c36" strokeWidth="4" strokeLinejoin="round" paintOrder="stroke">
            <text x={x(k)} y={top-(close?26:10)} fill={i===k?'white':'#d4f589'}>{val(v.score)}</text>
            {other!=null&&<text x={x(k)} y={(close?top:y(other))-10} fill="#ffbc79">{val(other)}</text>}
          </g>
        })}
        <text x="32"  y="201" fill="#d0e1da" fontSize="12">{date(days[0].date)}</text>
        {!!last&&<text x={end} y="201" fill="#d0e1da" fontSize="12" textAnchor="end">{date(days[last].date)}</text>}
      </svg></div>
      <div style={{display:'flex',justifyContent:'space-between',fontSize:13,flexWrap:'wrap'}}><span style={{color:'#d4f589'}}>● Daily BAR</span><span style={{color:'#ffbc79'}}>┄ {compare} · {val(values[i])}</span></div>
      {!!last&&<input aria-label="Inspect daily BAR" aria-valuetext={date(d.date)+' BAR '+val(d.score)} type="range" min={0} max={last} value={i} onChange={e=>setIndex(+e.target.value)} style={{width:'100%',accentColor:'#d4f589',height:32}}/>}
    </div>
    <div style={{display:'flex',gap:5,flexWrap:'wrap'}}>{['Average','Partners','Opponents'].map(v=><button key={v} className={'btn btn-sm '+(compare===v?'btn-primary':'btn-secondary')} style={{minHeight:42,flex:1}} aria-pressed={compare===v} onClick={()=>setCompare(v)}>{v}</button>)}</div>
    <div aria-live="polite"><div className="pa-top"><b>{date(d.date)} · {d.wins}–{d.losses}</b><Link to={'/history/'+d.games[0].gid}>Scores ›</Link></div>
      <div className="pa-metrics">{[['BAR',val(d.score)],['Partners',val(d.partnerAvg)],['Opponents',val(d.opponentAvg)]].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
      <small>{i?change(d.score-days[i-1].score)+' pts from the previous qualifying day':'First qualifying day in range'} · Rank #{d.rank}</small>
    </div>
    <details key={d.date}><summary style={{cursor:'pointer',padding:'12px 0',fontWeight:700}}>Performance vs. expectation · {date(d.date)}</summary><BarBreakdown day={d}/></details>
    <small>{last?'Swipe across the chart, tap a point or drag the slider. Each point is one qualifying day. ':'Another qualifying day will show the change. '}{note}</small>
  </section>
}