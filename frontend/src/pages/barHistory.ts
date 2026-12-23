import {overallBar} from './overallBar.ts'
import {avg,type Game} from './analytics.ts'

export function barHistory(games:Game[],from:string,to:string,player:string){
  const roster=overallBar(games,from,to,0)
  const me=roster.find(r=>r.name===player)
  if(!me)return null
  const lookup=new Map(roster.map(r=>[r.name,new Map(r.days.map(d=>[d.date,d.raw]))]))
  const mean=(xs:number[])=>xs.length?avg(xs):null
  const days=me.days.map(d=>{
    const values=(names:string[])=>names.flatMap(n=>lookup.get(n)?.get(d.date)??[])
    const partners=values(d.breakdown.map(b=>b.mate))
    const opponents=values(d.breakdown.flatMap(b=>b.opponents))
    const beaten=values(d.breakdown.flatMap(b=>b.won?b.opponents:[]))
    return {...d,partners,opponents,beaten,partnerAvg:mean(partners),opponentAvg:mean(opponents)}
  }).sort((a,b)=>a.date.localeCompare(b.date))
  return {days,score:me.score,partner:mean(days.flatMap(d=>d.partners)),opponent:mean(days.flatMap(d=>d.opponents)),
    beaten:mean(days.flatMap(d=>d.beaten)),best:Math.max(...days.map(d=>d.score)),low:Math.min(...days.map(d=>d.score))}
}
