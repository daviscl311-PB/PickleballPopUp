import {rate,type Game} from './analytics.ts'
export type Match={team1:string[];team2:string[]}
const seats=(g:Match)=>[...g.team1,...g.team2]
function pairs(names:string[]){
  return names.flatMap((a,i)=>names.slice(i+1).map(b=>[a,b]))
}
export function project(names:string[],played:Match[],history:Game[],eventId:number){
  const roster=[...new Set(names.filter(Boolean))].sort()
  if(roster.length<4)return []
  // Freeze skill estimates at session start so the next card stays predictable.
  const prior=rate(history.filter(g=>g.gid!==eventId))
  const rating=(n:string)=>{const xs=prior.get(n);return xs?.[xs.length-1]?.rating??1500}
  const games=played.slice()
  function best(four:string[]){
    return four.slice(1).map(b=>{
      const team1=[four[0],b],team2=four.filter(n=>!team1.includes(n))
      const strength=(t:string[])=>t.reduce((s,n)=>s+rating(n),0)/2
      const repeats=(t:string[])=>games.filter(g=>[g.team1,g.team2].some(side=>t.every(n=>side.includes(n)))).length
      const gap=Math.abs(strength(team1)-strength(team2))
      const previous=games.slice().reverse().find(g=>four.every(n=>seats(g).includes(n)))
      const sameMatch=previous&&[previous.team1,previous.team2].some(side=>team1.every(n=>side.includes(n)))
      const cost=gap+12*(repeats(team1)+repeats(team2))+(sameMatch?75:0)
      const served=(t:string[])=>games.reduce((s,g)=>s+t.filter(n=>g.team1.includes(n)).length,0)
      return served(team1)>served(team2)?{team1:team2,team2:team1,cost}:{team1,team2,cost}
    }).sort((a,b)=>a.cost-b.cost)[0]
  }
  function next(){
    const last=games.slice(-2)
    const seated=last.map(g=>seats(g))
    const without=(rest:string[])=>roster.filter(n=>!rest.includes(n))
    if(roster.length===6){
      // Choose a three-game cycle of disjoint rest pairs. Honour actual games,
      // including manual starts. Keep the most recent valid pair after a change.
      const rests=seated.map(without)
      const prev=rests[rests.length-1]
      const fixed=prev?.length===2? [prev]:[]
      if(fixed.length&&rests.length===2&&rests[0].length===2&&rests[0].every(n=>!prev.includes(n)))fixed.push(rests[0])
      const free=without(fixed.flat())
      if(free.length===2)return best(without(free))
      let choice:string[]=[],lowest=Infinity
      for(const rest of pairs(free)){
        const left=free.filter(n=>!rest.includes(n))
        for(const other of pairs(left)){
          const remaining=left.filter(n=>!other.includes(n))
          const cost=best(without(rest)).cost+best(without(other)).cost+(remaining.length?best(without(remaining)).cost:0)
          if(cost<lowest){lowest=cost;choice=rest}
        }
      }
      return best(without(choice))
    }
    // Least recently on court first. Break ties by appearances, then team balance.
    const priority=(n:string)=>{
      let last=-1,count=0
      games.forEach((g,i)=>{if(seats(g).includes(n)){last=i;count++}})
      return last*(games.length+1)+count
    }
    const byWait=roster.slice().sort((a,b)=>priority(a)-priority(b))
    const cutoff=priority(byWait[3])
    const required=byWait.filter(n=>priority(n)<cutoff)
    const tied=byWait.filter(n=>priority(n)===cutoff)
    // Size of a normal tied group is four. Seed larger groups in rating order.
    const pool=tied.length>10?tied.sort((a,b)=>rating(b)-rating(a)).slice(0,4):tied
    function fill(group:string[],start:number):ReturnType<typeof best>[]{
      if(group.length===4)return [best(group)]
      return pool.slice(start).flatMap((n,i)=>fill([...group,n],start+i+1))
    }
    return fill(required,0).sort((a,b)=>a.cost-b.cost)[0]
  }
  return Array.from({length:6},()=>{
    const {team1,team2}=next()
    games.push({team1,team2})
    return {team1,team2,rest:roster.filter(n=>!team1.includes(n)&&!team2.includes(n))}
  })
}
