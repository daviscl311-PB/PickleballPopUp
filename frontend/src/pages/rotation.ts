import {chance,rate,type Game} from './analytics.ts'
export type Match={team1:string[];team2:string[]}
export type RotationMode='balanced'|'variety'
export type Deferral=Match & {after:number;rest?:string}
export type RotationPlan={mode?:RotationMode;deferred?:Deferral|null}
const matchupKey=(g:Match)=>JSON.stringify([g.team1.slice().sort(),g.team2.slice().sort()].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))
export const rotationPlan=(players:unknown[]):RotationPlan=>(players[0] as {rotation_plan?:RotationPlan}|undefined)?.rotation_plan??{}
export function pendingDeferral(names:string[],played:Match[],plan:RotationPlan){
  const d=plan.deferred
  return d&&d.after<=played.length&&seats(d).every(n=>names.includes(n))&&!played.slice(d.after).some(g=>matchupKey(g)===matchupKey(d))?d:null
}
const seats=(g:Match)=>[...g.team1,...g.team2]
export function project(names:string[],played:Match[],history:Game[],eventId:number,rounds=6,plan:RotationPlan={}){
  const roster=[...new Set(names.filter(Boolean))].sort()
  if(roster.length<4)return []
  // Freeze skill estimates at session start so the next card stays predictable.
  const prior=rate(history.filter(g=>g.gid!==eventId))
  const rating=(n:string)=>{const xs=prior.get(n);return xs?.[xs.length-1]?.rating??1500}
  const strength=(t:string[])=>t.reduce((s,n)=>s+rating(n),0)/2
  const limited=roster.some(n=>(prior.get(n)?.length??0)<3)
  const games=played.slice()
  let deferred=pendingDeferral(roster,played,plan)
  // Rebuild from the full event, including games involving a departed player.
  // Each projected game updates these same counters without changing the event.
  const usage=new Map(roster.map(n=>[n,{played:0,wait:0,run:0,balance:0,lastSide:0,sideRun:0}]))
  const partnerships=new Map<string,number>(),opponents=new Map<string,number>()
  const key=(a:string,b:string)=>JSON.stringify([a,b].sort())
  const increment=(map:Map<string,number>,k:string)=>map.set(k,(map.get(k)??0)+1)
  function record(g:Match){
    const on=new Set(seats(g))
    for(const [name,u] of usage){
      if(on.has(name)){u.played++;u.run++;u.wait=0}
      else{u.wait++;u.run=0}
      // Rest turns leave the last court side and streak intact.
      if(on.has(name)){
        const side=g.team1.includes(name)?1:-1
        u.balance+=side
        u.sideRun=u.lastSide===side?u.sideRun+1:1
        u.lastSide=side
      }
    }
    for(const t of [g.team1,g.team2])if(t.length===2)increment(partnerships,key(t[0],t[1]))
    for(const a of g.team1)for(const b of g.team2)increment(opponents,key(a,b))
  }
  games.forEach(record)
  function best(four:string[]){
    const previous=games[games.length-1]
    // Compare individual serving minus receiving starts, even after roster changes.
    function sideCost(team:string[],side:number){
      return team.reduce((total,n)=>{
        const u=usage.get(n)!
        const repeat=u.lastSide===side?u.sideRun:0
        return total+7*side*Math.max(-4,Math.min(4,u.balance))+
          (repeat>=2?30:repeat*3)
      },0)
    }
    const repeats=(t:string[])=>partnerships.get(key(t[0],t[1]))??0
    const consecutive=(t:string[])=>previous&&[previous.team1,previous.team2].some(side=>t.every(n=>side.includes(n)))?1:0
    const choices=four.slice(1).flatMap(b=>{
      const team1=[four[0],b],team2=four.filter(n=>!team1.includes(n))
      const gap=Math.abs(strength(team1)-strength(team2))
      const rivals=team1.reduce((s,a)=>s+team2.reduce((v,b)=>v+(opponents.get(key(a,b))??0),0),0)
      const cost=gap+60*(repeats(team1)+repeats(team2))+12*rivals+
        100*(consecutive(team1)+consecutive(team2))
      return [orient(team1,team2),orient(team2,team1)]
      function orient(first:string[],second:string[]){
        const streaks=seats({team1:first,team2:second}).map(n=>{
          const u=usage.get(n)!
          return u.lastSide===(first.includes(n)?1:-1)?u.sideRun+1:1
        })
        return {team1:first,team2:second,cost:cost+sideCost(first,1)+sideCost(second,-1),
          preferred:deferred?(games.length===deferred.after
            ? (roster.filter(n=>!seats(deferred!).includes(n)).every(n=>four.includes(n))?0:1)
            : matchupKey({team1:first,team2:second})===matchupKey(deferred)?0:1):1,
          newPartners:Number(repeats(first)>0)+Number(repeats(second)>0),repeatPartners:repeats(first)+repeats(second),
          longest:Math.max(3,...streaks),extended:streaks.filter(x=>x>3).length}
      }
    })
    const delayedKey=deferred&&games.length===deferred.after?matchupKey(deferred):null
    const allowed=delayedKey?choices.filter(c=>matchupKey(c)!==delayedKey):choices
    return (allowed.length?allowed:choices).sort(compareMatches)[0]
  }
  // Avoid a fourth consecutive start on one side whenever the rest queue allows.
  type Choice={longest:number;extended:number;cost:number;preferred:number;newPartners:number;repeatPartners:number}
  function compareMatches(a:Choice,b:Choice){
    return a.longest-b.longest||a.extended-b.extended||a.preferred-b.preferred||
      (plan.mode==='variety'?(a.newPartners-b.newPartners||a.repeatPartners-b.repeatPartners):0)||a.cost-b.cost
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
    // One explicitly requested rest is an exception to the queue for this game only.
    const sit=deferred&&games.length===deferred.after&&roster.length>4?deferred.rest:undefined
    const byWait=roster.filter(n=>n!==sit).sort(compare)
    const cutoff=byWait[3]
    const required=byWait.filter(n=>compare(n,cutoff)<0)
    const tied=byWait.filter(n=>compare(n,cutoff)===0)
    // Bound the search for large, equally rested opening groups.
    const pool=tied.length>12?tied.sort((a,b)=>rating(b)-rating(a)).slice(0,12):tied
    function fill(group:string[],start:number):ReturnType<typeof best>[]{
      if(group.length===4)return [best(group)]
      return pool.slice(start).flatMap((n,i)=>fill([...group,n],start+i+1))
    }
    return fill(required,0).sort(compareMatches)[0]
  }
  return Array.from({length:rounds},()=>{
    const {team1,team2}=next()
    if(deferred&&games.length>deferred.after&&matchupKey({team1,team2})===matchupKey(deferred))deferred=null
    games.push({team1,team2})
    record({team1,team2})
    const win=Math.round(100*chance(strength(team1),strength(team2)))
    return {team1,team2,win,limited,rest:roster.filter(n=>!team1.includes(n)&&!team2.includes(n))}
  })
}
