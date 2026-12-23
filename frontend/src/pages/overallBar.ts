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
  // Ridge regression with two targets. Omit the game being evaluated.
  const names=people.map(p=>p.name), size=names.length
  const day=games.filter(g=>g.day===date&&valid(g))
  const design=day.map(g=>names.map(n=>g.leftside!.includes(n)?1:g.rightside!.includes(n)?-1:0))
  const estimates=new Map(day.map((game,skip)=>{
    // Solve (X'X + 3I) B = X' [margin, result]. Positive ridge keeps pivots nonzero.
    const matrix=names.map((_,i)=>Array.from({length:size+2},(_,j):number=>
      design.reduce<number>((total,row,t)=>{
        if(t===skip)return total
        const gap=day[t].a-day[t].b
        return total+row[i]*(j<size?row[j]:j===size?gap:Math.sign(gap))
      },i===j?3:0)))
    for(let i=0;i<size;i++){
      const pivot=matrix[i][i]
      matrix[i]=matrix[i].map(x=>x/pivot)
      for(let j=0;j<size;j++)if(j!==i){
        const factor=matrix[j][i]
        matrix[j]=matrix[j].map((x,k)=>x-factor*matrix[i][k])
      }
    }
    return [game,matrix] as const
  }))
  const rows=people.map(p=>{
    const breakdown=p.games.map(g=>{
      const left=g.leftside!.includes(p.name)
      const team=left?g.leftside!:g.rightside!,opponents=left?g.rightside!:g.leftside!
      const mate=team.find(n=>n!==p.name)!
      const margin=left?g.a-g.b:g.b-g.a
      const fit=estimates.get(g)!
      const baseline=(col:number)=>fit[names.indexOf(mate)][col]-sum(opponents.map(n=>fit[names.indexOf(n)][col]))
      const expected=baseline(size)
      const result=Math.max(-1,Math.min(1,baseline(size+1)))
      const delta=margin-expected
      const outcome=Math.sign(margin)-result
      return {g,mate,opponents,won:margin>0,margin,expected,delta,expectedWin:(result+1)/2,
        points:4*delta+20*outcome}
    })
    const raw=Math.max(0,Math.min(100,50+avg(breakdown.map(b=>b.points))))
    return {...p,date,breakdown,raw,score:tenth(raw),rank:0}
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
export const barExplanation='BAR compares you with an average substitute playing with your partner against your opponents. 50 is expected performance. Scoring margin and wins each carry 50% weight. Each estimate uses only the other doubles games that day.'
