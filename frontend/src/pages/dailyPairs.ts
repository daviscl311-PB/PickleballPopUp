export type Score = {team1:string[]|null;team2:string[]|null;s1:number;s2:number;n:number;session?:number}
type Pair = {a:string;b:string;wins:number;games:Score[]}

export function dailyPairs(scores:Score[],player=''){
  const opponents=new Map<string,Pair>(), partners=new Map<string,Pair>()
  const names=new Set<string>()
  let count=0
  function add(map:Map<string,Pair>,a:string,b:string,won:boolean,g:Score){
    const key=JSON.stringify([a,b])
    const row=map.get(key)??{a,b,wins:0,games:[] as Score[]}
    row.games.push(g)
    if(won)row.wins++
    map.set(key,row)
  }
  for(const g of scores){
    const {team1:l,team2:r,s1,s2}=g
    if(!complete(g)||!l||!r)continue
    for(const name of [...l,...r])names.add(name)
    if(player&&!l.includes(player)&&!r.includes(player))continue
    count++
    for(const [team,other,won] of [[l,r,s1>s2],[r,l,s2>s1]] as const){
      for(const a of team){
        if(player&&player!==a)continue
        const b=team[0]===a?team[1]:team[0]
        if(player||a<b)add(partners,a,b,won,g)
        for(const rival of other)add(opponents,a,rival,won,g)
      }
    }
  }
  function leaders(rows:Pair[],wins=false){
    const value=(p:Pair)=>wins?p.wins:p.games.length
    const best=Math.max(0,...rows.map(value))
    return rows.filter(p=>best>0&&value(p)===best).sort((x,y)=>x.a.localeCompare(y.a)||x.b.localeCompare(y.b))
  }
  const vs=[...opponents.values()],withTeam=[...partners.values()]
  const pairs=new Map<string,{a:string;b:string;together?:Pair;against?:Pair}>()
  for(const [kind,rows] of [['together',withTeam],['against',vs]] as const){
    for(const row of rows){
      const {a,b}=row
      if(!player&&a>b)continue
      const key=JSON.stringify([a,b])
      if(!pairs.has(key))pairs.set(key,{a,b})
      pairs.get(key)![kind]=row
    }
  }
  const records=[...pairs.values()].sort((x,y)=>x.a.localeCompare(y.a)||x.b.localeCompare(y.b))
  return {names:[...names].sort(),count,records,sections:[
    {label:'Most frequent opponents',rows:leaders(vs.filter(p=>player||p.a<p.b)),team:false,wins:false},
    {label:'Most wins against one opponent',rows:leaders(vs,true),team:false,wins:true},
    {label:'Most frequent partners',rows:leaders(withTeam),team:true,wins:false},
    {label:'Most wins together',rows:leaders(withTeam,true),team:true,wins:true}
  ]}
}


function complete(g:Score):g is Score & {team1:string[];team2:string[]} {
  const {team1:l,team2:r,s1,s2}=g
  return l?.length===2&&r?.length===2&&new Set([...l,...r]).size===4&&
    [s1,s2].every(s=>Number.isInteger(s)&&s>=0)&&s1!==s2
}

export function dailyRank(scores:Score[]){
  const games=scores.filter(complete)
  type Win={game:Score;opponents:string[];quality:number}
  const players=new Map<string,{name:string;played:number;wins:Win[]}>()
  for(const game of games){
    const [won,lost]=game.s1>game.s2?[game.team1,game.team2]:[game.team2,game.team1]
    for(const name of [...won,...lost]){
      const row=players.get(name)??{name,played:0,wins:[] as Win[]}
      row.played++
      if(won.includes(name))row.wins.push({game,opponents:lost,quality:0})
      players.set(name,row)
    }
  }
  const rows=[...players.values()].map(row=>{
    for(const win of row.wins){
      // Remove this loss, then add one neutral win and loss to the remaining games.
      win.quality=win.opponents.reduce((sum,name)=>{
        const opp=players.get(name)!
        return sum+50*(opp.wins.length+1)/(opp.played+1)
      },0)
    }
    const total=row.wins.reduce((sum,w)=>sum+w.quality,0)
    return {...row,score:Math.round(10*total/row.played)/10,rank:0}
  }).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name))
  rows.forEach((r,i)=>{r.rank=i&&r.score===rows[i-1].score?rows[i-1].rank:i+1})
  return rows
}
