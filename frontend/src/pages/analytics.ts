import type {CourtStart} from '../types'
export type Game={starts?:CourtStart[];gid:number;day:string;n:number;a:number;b:number;leftside:string[]|null;rightside:string[]|null}
export type Entry={g:Game;forTeam:string[];against:string[];mate:string;win:boolean;pf:number;pa:number;serve:boolean;expected:number;opp:number;rating:number;before:number;slot:number;count:number;afterLoss:boolean;change:boolean;expectedMate:number}
export const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0)
export const avg=(xs:number[])=>xs.length?sum(xs)/xs.length:NaN
export const pct=(xs:Entry[])=>100*avg(xs.map(x=>Number(x.win)))
export const signed=(n:number)=>Number.isFinite(n)?(n>0?'+':'')+n.toFixed(1):'—'
export const percent=(n:number)=>Number.isFinite(n)?+n.toFixed(1)+'%':'—'
export const close=(x:Entry)=>Math.abs(x.pf-x.pa)<=3
export const pairKey=(a:string,b:string)=>JSON.stringify([a,b].sort())
export function group<T>(rows:T[],key:(x:T)=>string){
  const m=new Map<string,T[]>()
  for(const r of rows){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k)!.push(r)}
  return m
}
export const chance=(a:number,b:number)=>1/(1+10**((b-a)/400))
export function valid(g:Game){
  return g.leftside?.length===2&&g.rightside?.length===2&&new Set([...g.leftside,...g.rightside]).size===4&&[g.a,g.b].every(x=>Number.isInteger(x)&&x>=0)&&g.a!==g.b
}
// Build the rating history before filtering so pregame expectations never use future results.
export function rate(games:Game[]){
  const ratings=new Map<string,number>(),history=new Map<string,Entry[]>()
  const get=(p:string)=>ratings.get(p)??1500
  for(const g of games){
    if(!valid(g))continue
    const a=g.leftside!,b=g.rightside!,ra=avg(a.map(get)),rb=avg(b.map(get))
    const delta=24*(Number(g.a>g.b)-chance(ra,rb))
    for(const [team,other,serve] of [[a,b,true],[b,a,false]] as const){
      const pf=serve?g.a:g.b,pa=serve?g.b:g.a
      for(const name of team){
        const list=history.get(name)||[],last=list[list.length-1],same=last?.g.gid===g.gid
        const mate=team.find(x=>x!==name)!,before=get(name),opp=serve?rb:ra
        list.push({g,forTeam:team,against:other,mate,pf,pa,serve,win:pf>pa,opp,before,rating:before+(serve?delta:-delta),
          expected:chance(serve?ra:rb,opp),expectedMate:chance((get(mate)+1500)/2,opp),
          slot:same?last.slot+1:1,count:0,afterLoss:same&&!last.win,change:same&&last.mate!==mate})
        history.set(name,list)
      }
    }
    for(const name of a)ratings.set(name,get(name)+delta)
    for(const name of b)ratings.set(name,get(name)-delta)
  }
  for(const xs of history.values()){
    for(let i=xs.length-1;i>=0;i--)xs[i].count=xs[i+1]?.g.gid===xs[i].g.gid?xs[i+1].count:xs[i].slot
  }
  return history
}
export function stats(xs:Entry[]){
  const n=xs.length,w=xs.filter(x=>x.win).length,pf=sum(xs.map(x=>x.pf)),pa=sum(xs.map(x=>x.pa))
  const expected=100*avg(xs.map(x=>x.expected)),win=pct(xs)
  let best=0,run=0
  for(const x of xs){run=x.win?Math.max(0,run)+1:Math.min(0,run)-1;best=Math.max(best,run)}
  return {xs,n,w,l:n-w,pf,pa,record:w+'–'+(n-w),win,expected,gap:win-expected,chem:(win-expected)*n/(n+10),
    margin:(pf-pa)/n,best,streak:n?(run>0?'W':'L')+Math.abs(run):'—',shut:xs.filter(x=>!x.pa).length,pickled:xs.filter(x=>x.pf===0&&x.pa>0).length,
    sos:avg(xs.map(x=>x.opp)),rating:xs[n-1]?.rating??NaN,gain:n?xs[n-1].rating-xs[0].before:NaN,
    lift:(win-100*avg(xs.map(x=>x.expectedMate)))*n/(n+10)}
}
export type RecordRow=ReturnType<typeof stats>&{name:string}
export function splits(xs:Entry[],partners:boolean):RecordRow[]{
  const m=new Map<string,Entry[]>()
  for(const x of xs)for(const name of partners?[x.mate]:x.against){
    if(!m.has(name))m.set(name,[])
    m.get(name)!.push(x)
  }
  return [...m].map(([name,list])=>({name,...stats(list)}))
}
export function phases(xs:Entry[]){
  const first=xs.filter(x=>x.count>=6&&x.slot<=3),last=xs.filter(x=>x.count>=6&&x.slot>x.count-3)
  return {first,last,delta:pct(last)-pct(first)}
}
export function shift(day:string,n:number){
  const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)
}

export function rankAward<T extends {name:string;n:number}>(rows:T[],score:(row:T)=>number,low=false){
  return rows.slice().sort((a,b)=>(low?1:-1)*(score(a)-score(b))||b.n-a.n||a.name.localeCompare(b.name))
}

export function awardWinners<T extends {name:string;n:number}>(rows:T[],score:(row:T)=>number,low=false){
  const sorted=rankAward(rows,score,low)
  return sorted.filter(row=>Math.abs(score(row)-score(sorted[0]))<1e-8)
}
