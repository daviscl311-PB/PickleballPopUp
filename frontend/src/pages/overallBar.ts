import {avg,group,sum,valid,type Game} from './analytics.ts'

function ranked<T extends {name:string;score:number;rank:number}>(rows:T[]){
  rows.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name))
  rows.forEach((r,i)=>{r.rank=i&&r.score===rows[i-1].score?rows[i-1].rank:i+1})
  return rows
}
const tenth=(v:number)=>Math.round(v*10+1e-9)/10
export function dayBar(games:Game[],date:string){
  const field=new Map<string,{name:string;wins:number;losses:number;pf:number;pa:number;diff:number;games:Game[]}>()
  for(const g of games){
    if(g.day!==date||!valid(g))continue
    for(const [team,pf,pa] of [[g.leftside!,g.a,g.b],[g.rightside!,g.b,g.a]] as const){
      for(const name of team){
        const p=field.get(name)??{name,wins:0,losses:0,pf:0,pa:0,diff:0,games:[] as Game[]}
        if(pf>pa)p.wins++
        else p.losses++
        p.pf+=pf
        p.pa+=pa
        p.diff+=pf-pa
        p.games.push(g)
        field.set(name,p)
      }
    }
  }
  const people=[...field.values()]
  // Midrank percentile. A tie earns half credit against each tied peer.
  const strengths=new Map(people.map(p=>{
    const ranks=(['wins','losses','diff'] as const).map(k=>100*sum(people.filter(q=>q!==p).map(q=>
      p[k]===q[k]?.5:Number(k==='losses'?p[k]<q[k]:p[k]>q[k])))/(people.length-1))
    return [p.name,avg([...ranks,100*p.wins/p.games.length,100*p.pf/(p.pf+p.pa)])]
  }))
  const rows=people.map(p=>{
    const breakdown=p.games.map(g=>{
      const left=g.leftside!.includes(p.name)
      const team=left?g.leftside!:g.rightside!,opponents=left?g.rightside!:g.leftside!
      const mate=team.find(n=>n!==p.name)!
      const won=left?g.a>g.b:g.b>g.a
      return {g,won,mate,opponents,mateRating:strengths.get(mate)!,credit:won?avg(opponents.map(n=>strengths.get(n)!)):0}
    })
    const self=strengths.get(p.name)!,opp=avg(breakdown.map(b=>b.credit)),partner=100-avg(breakdown.map(b=>b.mateRating))
    const raw=.3*self+.6*opp+.1*partner
    return {...p,date,breakdown,self,opp,partner,raw,score:tenth(raw),rank:0}
  })
  return {qualified:ranked(rows.filter(r=>r.games.length>=3)),short:rows.filter(r=>r.games.length<3)}
}
export function overallBar(games:Game[],from='',to='',minimum=20){
  const dates=group(games.filter(g=>g.day>=from&&(!to||g.day<=to)),g=>g.day)
  const daily=[...dates].flatMap(([date,list])=>dayBar(list,date).qualified)
  const rows=[...group(daily,d=>d.name)].map(([name,days])=>{
    const games=days.flatMap(d=>d.games),wins=sum(days.map(d=>d.wins))
    return {name,days,games,wins,win:wins/games.length,score:tenth(avg(days.map(d=>d.raw))),rank:0}
  })
  return ranked(rows.filter(r=>r.games.length>=minimum))
}
