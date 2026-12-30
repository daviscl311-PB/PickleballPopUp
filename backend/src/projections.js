// Same 1500 / K=24 doubles Elo and whole-percentage display as the projected lineup.
// Historical estimates exclude the entire session; saved pregame projections never change.
const validTeams=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===2&&b.length===2&&new Set([...a,...b]).size===4;
const validScores=(a,b)=>[a,b].every(n=>Number.isInteger(n)&&n>=0)&&a!==b;
const sameTeam=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(n=>b.includes(n));
const newRatings=()=>new Map();
const info=(ratings,n)=>ratings.get(n)||{rating:1500,n:0};
const strength=(ratings,t)=>t.reduce((s,n)=>s+info(ratings,n).rating,0)/2;
const chance=(a,b)=>1/(1+10**((b-a)/400));
function estimate(ratings,team1,team2,source='estimated'){
  if(!validTeams(team1,team2))return null;
  return {win:Math.round(100*chance(strength(ratings,team1),strength(ratings,team2))),
    limited:[...team1,...team2].some(n=>info(ratings,n).n<3),source};
}
function update(ratings,g){
  const a=g.leftside,b=g.rightside;
  if(!validTeams(a,b)||!validScores(g.a,g.b))return;
  const delta=24*(Number(g.a>g.b)-chance(strength(ratings,a),strength(ratings,b)));
  for(const [t,d] of [[a,delta],[b,-delta]])for(const n of t){
    const old=info(ratings,n);ratings.set(n,{rating:old.rating+d,n:old.n+1});
  }
}
function pregame(history,team1,team2){
  const ratings=newRatings();for(const g of history)update(ratings,g);
  const odds=estimate(ratings,team1,team2,'saved');
  return odds?{...odds,team1:[...team1],team2:[...team2],model:'elo-24-v1'}:null;
}
function snapshots(history){
  const byEvent=new Map(),ratings=newRatings();
  // analyticsGames is sorted by event time, event ID and game order.
  for(const g of history){
    if(!byEvent.has(g.gid))byEvent.set(g.gid,new Map(ratings));
    update(ratings,g);
  }
  return byEvent;
}
function attach(games,history){
  const byEvent=snapshots(history);
  return games.map(g=>{
    const p=g.projection;
    const saved=p?.model==='elo-24-v1'&&p.source==='saved'&&Number.isInteger(p.win)&&p.win>=0&&p.win<=100&&
      sameTeam(p.team1,g.team1)&&sameTeam(p.team2,g.team2);
    const data=saved?{win:p.win,limited:!!p.limited,source:'saved'}:
      byEvent.has(g.gid)?estimate(byEvent.get(g.gid),g.team1,g.team2):null;
    return {...g,projection:data};
  });
}
const outcome=g=>{
  if(!g.projection||!validTeams(g.team1,g.team2)||!validScores(g.s1,g.s2))return 'unavailable';
  const p=g.projection.win;
  return p===50?'even':(g.s1>g.s2)===(p>50)?'met':'upset';
};
function summarize(games){
  const rows=new Map(),upsets=[];
  let met=0,upset=0,even=0,saved=0,estimated=0,limited=0,unavailable=0;
  for(const g of games){
    if(!g.counted)continue;
    const result=outcome(g);
    if(result==='unavailable'){unavailable++;continue}
    if(g.projection.source==='saved')saved++;else estimated++;
    if(g.projection.limited)limited++;
    if(result==='met')met++;
    if(result==='upset'){
      upset++;
      upsets.push({gid:g.gid,n:g.n||null,sgid:g.sgid,players:g.s1>g.s2?g.team1:g.team2,
        opponents:g.s1>g.s2?g.team2:g.team1,odds:g.s1>g.s2?g.projection.win:100-g.projection.win,
        score:Math.max(g.s1,g.s2)+'–'+Math.min(g.s1,g.s2),source:g.projection.source,limited:g.projection.limited});
    }
    if(result==='even')even++;
    for(const [team,p,won] of [[g.team1,g.projection.win,g.s1>g.s2],[g.team2,100-g.projection.win,g.s2>g.s1]]){
      for(const name of team){
        const r=rows.get(name)||{player:name,n:0,w:0,expected:0,favW:0,favL:0,dogW:0,dogL:0,evenW:0,evenL:0};
        r.n++;r.w+=Number(won);r.expected+=p/100;
        const key=(p>50?'fav':p<50?'dog':'even')+(won?'W':'L');r[key]++;
        rows.set(name,r);
      }
    }
  }
  const round=x=>Math.round(x*100)/100;
  const players=[...rows.values()].map(r=>({...r,expected:round(r.expected),above:round(r.w-r.expected)}))
    .sort((a,b)=>b.dogW-a.dogW||b.above-a.above||a.player.localeCompare(b.player));
  const best=Math.max(0,...players.map(r=>r.dogW)),min=Math.min(Infinity,...upsets.map(r=>r.odds));
  return {met,upset,even,saved,estimated,limited,unavailable,players,
    award:best?{count:best,players:players.filter(r=>r.dogW===best).map(r=>r.player)}:null,
    biggest:upsets.filter(r=>r.odds===min)};
}
module.exports={pregame,attach,outcome,summarize};
