import {rate,type Game} from './analytics.ts'
export type Match={team1:string[];team2:string[]}
const seats=(g:Match)=>[...g.team1,...g.team2]
export function project(names:string[],played:Match[],history:Game[],eventId:number){
  const roster=[...new Set(names.filter(Boolean))].sort()
  if(roster.length<4)return []
  // Freeze skill estimates at session start so the next card stays predictable.
  const prior=rate(history.filter(g=>g.gid!==eventId))
  const rating=(n:string)=>{const xs=prior.get(n);return xs?.[xs.length-1]?.rating??1500}
  const games=played.slice()
  // Rebuild from the full event, including games involving a departed player.
  // Each projected game updates these same counters without changing the event.
  const usage=new Map(roster.map(n=>[n,{played:0,wait:0,run:0,served:0}]))
  const partnerships=new Map<string,number>(),opponents=new Map<string,number>()
  const key=(a:string,b:string)=>JSON.stringify([a,b].sort())
  const increment=(map:Map<string,number>,k:string)=>map.set(k,(map.get(k)??0)+1)
  function record(g:Match){
    const on=new Set(seats(g))
    for(const [name,u] of usage){
      if(on.has(name)){u.played++;u.run++;u.wait=0}
      else{u.wait++;u.run=0}
      if(g.team1.includes(name))u.served++
    }
    for(const t of [g.team1,g.team2])if(t.length===2)increment(partnerships,key(t[0],t[1]))
    for(const a of g.team1)for(const b of g.team2)increment(opponents,key(a,b))
  }
  games.forEach(record)
  function best(four:string[]){
    const previous=games[games.length-1]
    const strength=(t:string[])=>t.reduce((s,n)=>s+rating(n),0)/2
    const served=(t:string[])=>t.reduce((s,n)=>s+usage.get(n)!.served,0)
    const repeats=(t:string[])=>partnerships.get(key(t[0],t[1]))??0
    const consecutive=(t:string[])=>previous&&[previous.team1,previous.team2].some(side=>t.every(n=>side.includes(n)))?1:0
    return four.slice(1).map(b=>{
      const team1=[four[0],b],team2=four.filter(n=>!team1.includes(n))
      const gap=Math.abs(strength(team1)-strength(team2))
      const rivals=team1.reduce((s,a)=>s+team2.reduce((v,b)=>v+(opponents.get(key(a,b))??0),0),0)
      const cost=gap+60*(repeats(team1)+repeats(team2))+12*rivals+
        100*(consecutive(team1)+consecutive(team2))
      return served(team1)>served(team2)?{team1:team2,team2:team1,cost}:{team1,team2,cost}
    }).sort((a,b)=>a.cost-b.cost)[0]
  }
  function next(){
    // Longest wait first. Never sit twice if everyone waiting can fit.
    // At six, two consecutive starts make a player due for a break.
    const maxRun=roster.length>4?Math.ceil(4/(roster.length-4)):Infinity
    const compare=(a:string,b:string)=>{
      const x=usage.get(a)!,y=usage.get(b)!
      return y.wait-x.wait || Number(x.run>=maxRun)-Number(y.run>=maxRun) ||
        x.played-y.played || x.run-y.run
    }
    const byWait=roster.slice().sort(compare)
    const cutoff=byWait[3]
    const required=byWait.filter(n=>compare(n,cutoff)<0)
    const tied=byWait.filter(n=>compare(n,cutoff)===0)
    // Bound the search for large, equally rested opening groups.
    const pool=tied.length>12?tied.sort((a,b)=>rating(b)-rating(a)).slice(0,12):tied
    function fill(group:string[],start:number):ReturnType<typeof best>[]{
      if(group.length===4)return [best(group)]
      return pool.slice(start).flatMap((n,i)=>fill([...group,n],start+i+1))
    }
    return fill(required,0).sort((a,b)=>a.cost-b.cost)[0]
  }
  return Array.from({length:6},()=>{
    const {team1,team2}=next()
    games.push({team1,team2})
    record({team1,team2})
    return {team1,team2,rest:roster.filter(n=>!team1.includes(n)&&!team2.includes(n))}
  })
}
