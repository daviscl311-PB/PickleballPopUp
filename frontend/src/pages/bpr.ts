import {avg,chance,group,type Entry} from './analytics.ts'

const tenth=(n:number)=>Math.round(n*10)/10
export function performance(players:{name:string;xs:Entry[]}[]){
  const days=new Map<string,Map<string,{prior:number;wins:number;n:number}>>()
  for(const {name,xs} of players){
    for(const [day,games] of group(xs,x=>x.g.day)){
      if(!days.has(day))days.set(day,new Map())
      days.get(day)!.set(name,{prior:chance(games[0].before,1500),wins:games.filter(x=>x.win).length,n:games.length})
    }
  }
  const rows=players.filter(p=>p.xs.length).map(({name,xs})=>{
    const games=xs.map(x=>{
      const strength=(who:string,won:boolean)=>{
        const p=days.get(x.g.day)!.get(who)!
        return .7*p.prior+.3*(p.wins-Number(won)+1)/(p.n+1)
      }
      const mate=strength(x.mate,x.win)
      const opponents=x.against.map(a=>strength(a,!x.win))
      const opp=avg(opponents)
      // Compare an average replacement plus this partner with the opposing team.
      const team=(.5+mate)/2
      const expected=team*(1-opp)/(team*(1-opp)+opp*(1-team))
      const result=Number(x.win)
      return {x,mate,opp,expected,quality:result*opp,adjusted:(1+result-expected)/2}
    })
    const wins=xs.filter(x=>x.win).length,win=wins/xs.length
    const expected=avg(games.map(g=>g.expected))
    const quality=avg(games.map(g=>g.quality)),adjusted=avg(games.map(g=>g.adjusted))
    return {name,xs,games,wins,win,expected,quality,adjusted,carry:tenth(100*(win-expected)),
      score:tenth(50*quality+30*adjusted+20*win),rank:0,
      mate:avg(games.map(g=>g.mate)),opp:avg(games.map(g=>g.opp))}
  }).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name))
  rows.forEach((r,i)=>{r.rank=i&&r.score===rows[i-1].score?rows[i-1].rank:i+1})
  return rows
}

export function carryWinners(rows:ReturnType<typeof performance>,minimum=3){
  const eligible=rows.filter(r=>r.games.length>=minimum&&r.carry>0)
  const best=Math.max(0,...eligible.map(r=>r.carry))
  return eligible.filter(r=>r.carry===best)
}
