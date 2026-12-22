// Compare today's results with a frozen 30-day baseline, excluding today.
const { playerStats } = require('./stats');
const rate = p => p.w / (p.w + p.l);
const signed = n => (n > 0 ? '+' : '') + n;
function stories(stats, games, prior, edition=0) {
  if(!stats.length) return {notes:[],extra:[],roast:''};
  const history = new Map(playerStats(prior).map(p=>[p.player,p]));
  const extra=[], changes=[], notes=[], used=new Set();
  for(const p of stats) {
    const name=p.player, old=history.get(name), opponents=new Map();
    for(const [list,period] of [[prior,'then'],[games,'now']]){
      for(const g of list) {
        const side=g.team1.includes(name)?1:g.team2.includes(name)?2:0;
        if(!side) continue;
        const won=(side===1)===(g.s1>g.s2);
        for(const other of side===1?g.team2:g.team1){
          const r=opponents.get(other)||{other,then:[0,0],now:[0,0]};
          r[period][won?0:1]++; opponents.set(other,r);
        }
      }
    }
    const rival=[...opponents.values()].filter(r=>r.now[0]+r.now[1] && r.then[0]+r.then[1]>=2)
      .sort((a,b)=>b.then[0]+b.then[1]-a.then[0]-a.then[1])[0];
    const delta=old && old.w+old.l>=5 && p.w+p.l>=3 ? Math.round(100*(rate(p)-rate(old))) : null;
    if(delta!==null) changes.push({name,delta});
    const line=delta===null?'Building a baseline.':signed(delta)+' percentage points vs. '+old.w+'–'+old.l+' over the prior 30 days.';
    let duel='';
    if(rival){
      const {other,then,now}=rival;
      duel=' Against '+other+': '+now.join('–')+' today, '+then.join('–')+' previously. ';
      const lead=then[0]-then[1], swing=now[0]-now[1];
      const line=swing===0?'The peace treaty held for one afternoon.':
        lead<0 && swing>0?'Somebody finally cancelled the standing reservation.':
        lead>0 && swing<0?'The understudy just took the lead.':
        now[1]===0 && then[1]===0?'Still waiting on the first crack in the streak.':
        now[0]===0 && then[0]===0?'The scouting report could use a second opinion.':
        now[0]>=3 && !now[1]?'Three meetings would have been plenty of evidence.':
        now[1]>=3 && !now[0]?'At some point this qualifies as a recurring appointment.':
        swing>0?'Bragging rights secured until the next lunch break.':'The rematch request is practically writing itself.';
      if(!used.has(line)){duel+=line;used.add(line);}
    }
    const streak=Number(p.streak.slice(1))>=3?' Closed on '+p.streak.slice(1)+(p.streak.startsWith('W')?' straight wins.':' straight losses.'):'';
    notes.push({name,record:p.w+'–'+p.l,text:line+streak+duel,delta});
  }
  changes.sort((a,b)=>b.delta-a.delta);
  for(const [top,title] of [[true,'Most improved'],[false,'Biggest slide']]){
    const target=top?changes[0]:changes.at(-1);
    if(target && (top?target.delta>0:target.delta<0)) extra.push(title+': '+changes.filter(c=>c.delta===target.delta).map(c=>c.name).join(', ')+' ('+signed(target.delta)+' pp)');
  }
  // Shrink sparse records toward .500 with two wins and two losses.
  const strength=names=>names.reduce((v,n)=>{const p=history.get(n);return v+(p.w+2)/(p.w+p.l+4);},0)/names.length;
  let gap=0, upset='';
  games.forEach((g,i)=>{
    if(![...g.team1,...g.team2].every(n=>{const p=history.get(n);return p && p.w+p.l>=5;}))return;
    const [win,loss]=g.s1>g.s2?[g.team1,g.team2]:[g.team2,g.team1];
    const diff=strength(loss)-strength(win);
    if(diff>gap && diff>=.005){
      gap=diff;upset='Biggest upset · game '+(i+1)+': '+win.join(' & ')+' beat '+loss.join(' & ')+' '+Math.max(g.s1,g.s2)+'–'+Math.min(g.s1,g.s2)+'. Their adjusted win rate was '+Math.round(100*diff)+' percentage points lower.';
    }
  });
  if(upset)extra.push(upset);
  const low=[...stats].sort((a,b)=>rate(a)-rate(b)||a.diff-b.diff)[0];
  const n=low.player;
  const jokes=[
    n+' scored '+low.pf+' and allowed '+low.pa+'. A generous host, even on a court with no guests.',
    'The committee reviewed all '+(low.w+low.l)+' of '+n+'’s games. The committee is taking tomorrow off.',
    n+' went '+low.w+'–'+low.l+'. The postgame interview has been moved to the witness protection program.',
    n+' put up '+low.pf+' points. We checked twice, mostly at the request of '+n+'.',
    'A hush fell over the BARn as '+n+' finished '+low.w+'–'+low.l+'. Even the group chat needed a minute.'
  ];
  if(low.closeL>=2)jokes.unshift(n+' lost '+low.closeL+' close games. A remarkable commitment to keeping the audience interested right up to the disappointment.');
  if(low.l===0 || stats.every(p=>rate(p)===rate(low)))jokes.splice(0,jokes.length,'Everybody tied on win percentage. A heroic amount of laundry for a draw.','A dead heat. The only clear winner was the electric company.');
  const rotating=games.reduce((seed,g)=>seed+Number(g.sgid||0),0);
  return {notes,extra,roast:jokes[(rotating+edition)%jokes.length]};
}

// Only anonymous player labels and numeric score data leave the server.
async function aiRoast(stats, priorText) {
  if(!process.env.OPENAI_API_KEY) return null;
  const facts=stats.map((p,i)=>({id:'P'+i,wins:p.w,losses:p.l,points:p.pf,allowed:p.pa,closeLosses:p.closeL,streak:p.streak}));
  const response=await fetch('https://api.openai.com/v1/responses',{
    method:'POST',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.RECAP_MODEL||'gpt-4.1-mini',store:false,max_output_tokens:150,
      instructions:'Give one original witty British sports commentator roast for a recreational pickleball group. Two sentences, under 55 words. Reference a specific supplied game statistic. Use exact player IDs such as P0. Only tease play on court. No personal insults, invented facts or markdown. Vary the angle.',
      input:JSON.stringify({players:facts,angle:priorText%2?'dry understatement':'mock dramatic play-by-play'})})
  });
  if(!response.ok) return null;
  const result=await response.json();
  const raw=result.output?.flatMap(x=>x.content||[]).find(x=>x.type==='output_text')?.text?.trim();
  if(!raw || raw.length>480 || !/\bP\d+\b/.test(raw) || /https?:|www\./i.test(raw))return null;
  if([...raw.matchAll(/\bP(\d+)\b/g)].some(m=>!stats[Number(m[1])]))return null;
  return raw.replace(/\bP(\d+)\b/g,(_,i)=>stats[Number(i)].player);
}
module.exports={stories,aiRoast};
