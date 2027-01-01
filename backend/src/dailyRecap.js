// Daily recap. No messaging until both the operator and the player enable it.
const db = require('./db');
const recapHighlights = import('./recapHighlights.mjs');
const { requireUser, requireAdmin } = require('./auth');
const { playerStats } = require('./stats');
const { sendSmsToUser,pictureStatus } = require('./sms');
const cover=require('./cover');
async function picture(view,base){
  if(!pictureStatus || process.env.SMS_DRY_RUN==='1')return null;
  const status=await pictureStatus();
  return status==='SMS link only'?null:cover.media(view,base);
}
const { parts, venueTz } = require('./tz');

async function finishedGames(where, params) {
  const { rows } = await db.query(`
    SELECT sg.SGID AS sgid, sg.StartedAt AS started, sg.EndedAt AS ended, sg.GID AS gid, sg.Team1Score AS s1, sg.Team2Score AS s2, sgp.Team AS team, u.Username AS username, u.UID AS uid
    FROM SubGames sg
    JOIN Games g ON g.GID = sg.GID
    JOIN SubGamePlayers sgp ON sgp.SGID = sg.SGID
    JOIN Users u ON u.UID = sgp.UID
    WHERE sg.Status = 'completed' AND ${where}
    ORDER BY g.GameTime, g.GID, sg.CreatedAt, sg.SGID, sgp.Seat NULLS LAST, u.Username
  `, params);
  const timers = new Map(), ids = new Map(), games = new Map();
  for (const r of rows) {
    const ms=r.started && r.ended ? new Date(r.ended)-new Date(r.started) : 0;
    if(ms>0)timers.set(r.sgid,ms);
    ids.set(r.username, r.uid);
    if (!games.has(r.sgid)) games.set(r.sgid, { sgid: r.sgid, gid: r.gid, s1: r.s1, s2: r.s2, team1: [], team2: [] });
    games.get(r.sgid)[r.team === 1 ? "team1" : "team2"].push(r.username);
  }
  return { timers, ids, games: [...games.values()].filter(g => g.team1.length && g.team2.length && Number.isInteger(g.s1) && Number.isInteger(g.s2) && g.s1 !== g.s2) };
}

function highlights(stats,games,date){
  if (!stats.length) return {headline:'No finished games yet.',roast:'',awards:[]};
  const ranked=[...stats].sort((a,b)=>b.w*(a.w+a.l)-a.w*(b.w+b.l)||b.diff-a.diff||b.w-a.w);
  const best=ranked[0];
  const margin=[...stats].sort((a,b)=>b.diff-a.diff)[0];
  const clutch=[...stats].sort((a,b)=>b.closeW-a.closeW||a.closeL-b.closeL)[0];
  const pairs=new Map();
  for(const g of games) for(const [team,gap] of [[g.team1,g.s1-g.s2],[g.team2,g.s2-g.s1]]){
    if(team.length!==2) continue;
    const key=JSON.stringify([...team].sort());
    const pair=pairs.get(key)||{name:team.join(' & '),w:0,l:0,diff:0};
    pair[gap>0?'w':'l']++; pair.diff+=gap; pairs.set(key,pair);
  }
  const duo=[...pairs.values()].sort((a,b)=>b.w-a.w||a.l-b.l||b.diff-a.diff)[0];
  const awards=[`Point leader: ${margin.player} (${margin.diff>0?'+':''}${margin.diff})`];
  if(clutch.closeW) awards.push(`Close games (within 3): ${clutch.player} ${clutch.closeW}-${clutch.closeL}`);
  if(duo) awards.push(`Most doubles wins: ${duo.name} (${duo.w}-${duo.l})`);
  return {headline:`${best.player} leads at ${best.w}-${best.l} (${best.winPct}%). Games: ${games.length}. Players: ${stats.length}. Shutouts: ${games.filter(g=>!g.s1||!g.s2).length}.`,awards,roast:''};
}
// Daily BAR mirrors frontend/src/pages/overallBar.ts for server-rendered covers and texts.
const sum = (xs)=>xs.reduce((a, b)=>a + b, 0);
const avg = (xs)=>xs.length ? sum(xs) / xs.length : NaN;
function valid(g) {
    return g.leftside?.length === 2 && g.rightside?.length === 2 && new Set([
        ...g.leftside,
        ...g.rightside
    ]).size === 4 && [
        g.a,
        g.b
    ].every((x)=>Number.isInteger(x) && x >= 0) && g.a !== g.b;
}
function ranked(rows) {
    rows.sort((a, b)=>b.score - a.score || a.name.localeCompare(b.name));
    rows.forEach((r, i)=>{
        r.rank = i && r.score === rows[i - 1].score ? rows[i - 1].rank : i + 1;
    });
    return rows;
}
const tenth = (v)=>Math.round(v * 10 + 1e-9) / 10;
function dayBar(games, date) {
    const field = new Map();
    for (const g of games){
        if (g.day !== date || !valid(g)) continue;
        for (const [team, pf, pa] of [
            [
                g.leftside,
                g.a,
                g.b
            ],
            [
                g.rightside,
                g.b,
                g.a
            ]
        ]){
            for (const name of team){
                const p = field.get(name) ?? {
                    name,
                    wins: 0,
                    losses: 0,
                    pf: 0,
                    pa: 0,
                    diff: 0,
                    games: []
                };
                if (pf > pa) p.wins++;
                else p.losses++;
                p.pf += pf;
                p.pa += pa;
                p.diff += pf - pa;
                p.games.push(g);
                field.set(name, p);
            }
        }
    }
    const people = [
        ...field.values()
    ];
    const names = people.map((p)=>p.name), size = names.length;
    const day = games.filter((g)=>g.day === date && valid(g));
    const design = day.map((g)=>names.map((n)=>g.leftside.includes(n) ? 1 : g.rightside.includes(n) ? -1 : 0));
    const estimates = new Map(day.map((game, skip)=>{
        const matrix = names.map((_, i)=>Array.from({
                length: size + 2
            }, (_, j)=>design.reduce((total, row, t)=>{
                    if (t === skip) return total;
                    const gap = day[t].a - day[t].b;
                    return total + row[i] * (j < size ? row[j] : j === size ? gap : Math.sign(gap));
                }, i === j ? 3 : 0)));
        for(let i = 0; i < size; i++){
            const pivot = matrix[i][i];
            matrix[i] = matrix[i].map((x)=>x / pivot);
            for(let j = 0; j < size; j++)if (j !== i) {
                const factor = matrix[j][i];
                matrix[j] = matrix[j].map((x, k)=>x - factor * matrix[i][k]);
            }
        }
        return [
            game,
            matrix
        ];
    }));
    const rows = people.map((p)=>{
        const breakdown = p.games.map((g)=>{
            const left = g.leftside.includes(p.name);
            const team = left ? g.leftside : g.rightside, opponents = left ? g.rightside : g.leftside;
            const mate = team.find((n)=>n !== p.name);
            const margin = left ? g.a - g.b : g.b - g.a;
            const fit = estimates.get(g);
            const baseline = (col)=>fit[names.indexOf(mate)][col] - sum(opponents.map((n)=>fit[names.indexOf(n)][col]));
            const expected = baseline(size);
            const result = Math.max(-1, Math.min(1, baseline(size + 1)));
            const delta = margin - expected;
            const outcome = Math.sign(margin) - result;
            return {
                g,
                mate,
                opponents,
                won: margin > 0,
                margin,
                expected,
                delta,
                expectedWin: (result + 1) / 2,
                points: 4 * delta + 20 * outcome
            };
        });
        const raw = Math.max(0, Math.min(100, 50 + avg(breakdown.map((b)=>b.points))));
        return {
            ...p,
            date,
            breakdown,
            raw,
            score: tenth(raw),
            rank: 0
        };
    });
    return {
        qualified: ranked(rows.filter((r)=>r.games.length >= 3)),
        short: rows.filter((r)=>r.games.length < 3)
    };
}

// Keep timing separate from the score fingerprint used by locked editions.
function columnFacts(games, timers, stats) {
  const clock=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');
  const results=games.map((g,i)=>{
    const ms=timers.get(g.sgid)||0;
    return {game:i+1,ms,time:ms?clock(ms):'untimed',team1:g.team1,team2:g.team2,score:g.s1+'–'+g.s2,
      winners:g.s1>g.s2?g.team1:g.team2};
  });
  const timed=results.filter(g=>g.ms).sort((a,b)=>b.ms-a.ms);
  const longest=timed.filter(g=>Math.floor(g.ms/1000)>=Math.floor((timed[2]?.ms||0)/1000));
  const total=list=>list.reduce((sum,g)=>sum+g.ms,0);
  const players=stats.map(p=>{
    const played=g=>g.team1.includes(p.player)||g.team2.includes(p.player);
    const marathons=longest.filter(played);
    const court=total(timed.filter(played));
    const record=list=>list.filter(played).map(g=>'Game '+g.game+' '+(g.winners.includes(p.player)?'won':'lost')+' '+g.score+' ('+g.time+')');
    return {...p,gameLog:record(results),longestTwo:record(timed.slice(0,2)),closeW:games.filter(g=>Math.abs(g.s1-g.s2)<=3&&(g.s1>g.s2?g.team1:g.team2).includes(p.player)).length,court:Math.floor(court/1000),courtTime:clock(court),longGames:marathons.length,
      longTime:clock(total(marathons)),longWins:marathons.filter(g=>g.winners.includes(p.player)).length,
      pickles:results.filter(g=>played(g)&&!g.winners.includes(p.player)&&/^0–|–0$/.test(g.score)).length};
  });
  const awards=[];
  function award(title,metric,why){
    const high=Math.max(...players.map(metric));
    if(!Number.isFinite(high)||high<=0)return;
    const winners=players.filter(p=>metric(p)===high);
    awards.push(title+' — '+winners.map(p=>p.player+' ('+why(p)+')').join(', '));
  }
  award('King of the Court',p=>p.w/(p.w+p.l),p=>'best win rate, '+p.w+'–'+p.l);
  award('BAR Champion',p=>p.barRank===1?1:0,p=>'#1 BAR, '+p.bar);
  award('Iron Lung',p=>p.court,p=>p.courtTime+' on court, most recorded time');
  if(longest.length>=3 && timed.length>longest.length)
    award('Time Bandit',p=>p.longGames,p=>p.longGames+' of the '+longest.length+' longest, '+p.longTime+' combined');
  award('Ice in His Veins',p=>p.closeW,p=>p.closeW+' close wins, most within 3 points');
  award('Pickle Jar',p=>p.pickles,p=>p.pickles+' shutout '+(p.pickles===1?'loss':'losses')+', most today');
  const lines=[];
  if(timed.length){
    const sum=total(timed);
    lines.push(timed.length+' of '+games.length+' timed · '+clock(sum)+' total · '+clock(sum/timed.length)+' average (min:sec)');
    const line=g=>'Game '+g.game+' · '+g.time+' · '+g.team1.join(' & ')+' '+g.score+' '+g.team2.join(' & ');
    lines.push('Longest games',...longest.map(line));
    const shortest=timed[timed.length-1].time;
    const fast=timed.filter(g=>g.time===shortest&&!longest.includes(g));
    if(fast.length)lines.push('Shortest',...fast.map(line));
  }
  const shutoutGames=results.filter(g=>/^0–|–0$/.test(g.score)).map(g=>g.game);
  return {players,results,awards,lines,shutoutGames};
}

function assembleColumn(story,clockNote,facts){
  const captions={
    'King of the Court':'Winning is a lot easier to explain than the BAR formula.',
    'BAR Champion':'The calculator has spoken. Appeals will be heard at lunch.',
    'Iron Lung':'At this point the bench is just somewhere to leave a water bottle.',
    'Time Bandit':'Some people play pickleball. Others book it by the hour.',
    'Ice in His Veins':'Apparently a comfortable lead would spoil the occasion.'
  };
  const sections=[facts.results.length+' games · '+facts.players.length+' players · '+facts.shutoutGames.length+' shutout'+(facts.shutoutGames.length===1?'':'s'),story];
  if(facts.lines.length)sections.push(['⏱ The story behind the clock',...facts.lines,clockNote].filter(Boolean).join('\n'));
  if(facts.awards.length)sections.push(['🏆 Unofficial awards',...facts.awards.map(a=>{
    if(a.startsWith('Pickle Jar — ')){
      const ids=facts.shutoutGames;
      if(ids.length===1){
        const g=facts.results[ids[0]-1];
        return a+' — Game '+g.game+', '+g.score+'. '+(g.ms?'They had '+g.time+' to come up with a point.':'The scoreboard could have used a second opinion.');
      }
      return a+' — Shutouts in games '+ids.join(', ')+'.';
    }
    const caption=captions[a.split(' — ')[0]];
    return caption?a+' — '+caption:a;
  })].join('\n\n'));
  return sections.join('\n\n');
}

async function report(date){
  const {ids,games,timers}=await finishedGames("(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date = $2",[venueTz(),date]);
  const ratings=dayBar(games.map(g=>({day:date,leftside:g.team1,rightside:g.team2,a:g.s1,b:g.s2})),date).qualified;
  const stats=playerStats(games).map(p=>{
    const row=ratings.find(r=>r.name===p.player);
    return {...p,bar:row?.score??null,barRank:row?.rank??null};
  });
  const view={date,gameCount:games.length,stats,...highlights(stats,games,date)};
  Object.defineProperty(view,'column',{value:columnFacts(games,timers,stats)});
  return {ids,games,view};
}

async function init(){
  await db.query(`ALTER TABLE Users ADD COLUMN IF NOT EXISTS DailyRecapPhone TEXT;
    ALTER TABLE Users ADD COLUMN IF NOT EXISTS RecapDeclined BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS SmsPausedBy INTEGER,
      ADD COLUMN IF NOT EXISTS RecapConfirmedBy INTEGER,
      ADD COLUMN IF NOT EXISTS RecapConfirmedAt TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS RecapCovers(edition TEXT PRIMARY KEY,token TEXT UNIQUE NOT NULL,picture BYTEA NOT NULL,
      expires TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '7 days');
    CREATE TABLE IF NOT EXISTS RecapBuild(day DATE PRIMARY KEY,stage TEXT NOT NULL DEFAULT 'queued',
      started TIMESTAMPTZ NOT NULL DEFAULT now(),attempts INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1);
    ALTER TABLE RecapBuild ADD COLUMN IF NOT EXISTS failure TEXT;
    CREATE TABLE IF NOT EXISTS RecapReview(day DATE PRIMARY KEY,scores TEXT NOT NULL,copy JSONB NOT NULL,
      state TEXT NOT NULL DEFAULT 'draft',version INTEGER NOT NULL DEFAULT 1,picture BYTEA);
    ALTER TABLE RecapReview ADD COLUMN IF NOT EXISTS sendAt TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS audience JSONB, ADD COLUMN IF NOT EXISTS artStarted TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS DailyRecapDelivery (
      PlayDate DATE NOT NULL, PlayerId TEXT NOT NULL, State TEXT NOT NULL,
      ClaimedAt TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(PlayDate,PlayerId));
    CREATE OR REPLACE FUNCTION clear_daily_consent() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      -- Only an admin pause keeps the existing recap preference. STOP, even during a pause, revokes it.
      IF OLD.SmsOptIn AND NOT NEW.SmsOptIn AND NEW.SmsPausedBy IS NOT NULL
         AND OLD.PhoneNumber IS NOT DISTINCT FROM NEW.PhoneNumber THEN
        RETURN NEW;
      END IF;
      NEW.SmsPausedBy := NULL;
      IF NOT NEW.SmsOptIn OR OLD.PhoneNumber IS DISTINCT FROM NEW.PhoneNumber THEN
        IF OLD.DailyRecapPhone IS NOT NULL THEN NEW.RecapDeclined := TRUE; END IF;
        NEW.DailyRecapPhone := NULL;
      END IF;
      RETURN NEW;
    END; $$;
    DROP TRIGGER IF EXISTS reset_daily_optin ON Users;
    CREATE TRIGGER reset_daily_optin BEFORE UPDATE OF SmsOptIn, PhoneNumber ON Users FOR EACH ROW EXECUTE FUNCTION clear_daily_consent();`);
}

const {createHash}=require('node:crypto');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const writerReady=()=>!!process.env.OPENAI_API_KEY&&process.env.RECAP_AI_WRITING==='1';
function writerFailure(e){
  if(/^Writer [0-9]{3} [a-z_ ]+$|^Invalid writing (headline|sub|quip|summary|roast|scene)$/.test(e.message))return e.message;
  if(e.name==='TimeoutError')return 'Writing timed out';
  if(e.name==='SyntaxError'||e.message==='Incomplete writing')return 'Incomplete writing';
  if(e.message==='fetch failed')return 'Writer connection failed';
  return 'Draft processing failed';
}
function fitWriting(text,n){
  const clean=text.trim();
  if(clean.length<=n)return clean;
  const prefix=clean.slice(0,n-1).replace(/\s+\S*$/,'').trimEnd();
  const sentence=prefix.match(/^([\s\S]*[.!?])(?:\s|$)/);
  return sentence?.[1]||prefix.replace(/[\ud800-\udbff]$/,'')+'…';
}
async function writeDay(view,notes='',target='',tone='friendly',previous=''){
  const keys=['headline','sub','quip','summary','roast','scene','clockNote'];
  const signal=AbortSignal.timeout(55000);
  async function generate(draft){
  const response=await fetch('https://api.openai.com/v1/responses',{
    method:'POST',signal,
    headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.RECAP_MODEL||'gpt-5.4-mini',store:false,max_output_tokens:4000,
      text:{format:{type:'json_schema',name:'recap',strict:true,schema:{
        type:'object',additionalProperties:false,required:keys,properties:Object.fromEntries(keys.map(k=>[k,{type:'string'}]))
      }}},
      instructions:`Write The BARn Burner for friends who play pickleball together in Fairhope. Write plain, conversational American English. Use paddle, never racket. Sound like a local sports columnist who knows the group, with the dry delivery of a British golf commentator. Give the day a plot. Open with a sharp, specific contrast, follow two or three surprising threads through the actual games and give the rest of the group a quick mention. Avoid generic filler, clichés and roll calls. Earn every joke with a fact. Build to one sharp callback in the roast. No stock jokes about paperwork, zoning, municipal services, ledgers or committees. Make it sound like a friend telling the guys what happened over lunch. A good joke could only have happened to this player today. Look for patterns across the longest games and their scores. Do not mention shutouts in the story or roast. Leave them to the automatic Pickle Jar award. A doubles shutout is one game with two losing players. Never count player awards as games. Never invent events, quotations, motives, shots or stats. Editor notes are the only extra source of anecdotes. Respect exclusions in your prose. Keep editorial directions private. Never recycle previous lines.
Return plain text JSON fields. headline: punchy newspaper headline up to 55 characters. sub: short verified score line up to 90. quip: witty cover caption up to 90. summary: 2–4 short paragraphs separated by blank lines, max 1050 characters. Include the day's BAR leader, score and rank if available. Distinguish BAR from win rate. clockNote: up to 280 characters of funny commentary on a real timing pattern, e.g. a shutout that took longer than a close game. Empty if untimed. Times are minutes:seconds. Untimed games count for results only. The app prints the award titles, winners, reasons, times and matchups separately. Do not repeat those lists or add headings in the prose. roast: up to 480 characters, name the target if supplied, otherwise pick the best comic angle. Give the stat, build the joke, land a final punchline. Friendly means gentle and encouraging, normal means pointed locker-room banter, hard means merciless about their game. Only tease play. No personal attacks. scene: vivid cartoon direction under 300 characters based on the joke with the featured players named on their shirts.`,
      input:JSON.stringify({date:view.date,games:view.gameCount,...view.column,notes,target,tone,previous,draft,
        task:draft?'Act as the final sports editor. Return the corrected complete draft using the same schema. Audit each sentence including the roast and captions against the player gameLog, longestTwo and verified awards. Scores are team1 then team2. Use the explicit won/lost labels. Only Iron Lung has the most court time. Time Bandit means appearances, not most time. Remove unsupported claims about who carried a team, sequence or speed of untimed games. Keep the best joke and sharpen the punchline. Prefer short concrete sentences over forced metaphors. Never print editing notes.':'Write a first draft.'})})
  });
  if(!response.ok){
    const info=(await response.json().catch(()=>({}))).error;
    const hint=['insufficient_quota','rate_limit_exceeded','invalid_api_key','model_not_found','unsupported_parameter','invalid_json_schema','invalid_value'].includes(info?.code)?info.code:'request declined';
    throw Error('Writer '+response.status+' '+hint);
  }
  const result=await response.json();
  if(result.status==='incomplete')throw Error('Incomplete writing');
  return JSON.parse(result.output?.flatMap(x=>x.content||[]).find(x=>x.type==='output_text')?.text||'{}');
  }
  const raw=await generate(await generate());
  const out={};
  for(const [key,n] of Object.entries({headline:65,sub:110,quip:110,summary:1150,roast:600,scene:350})){
    if(typeof raw[key]!=='string'||!raw[key].trim())throw Error('Invalid writing '+key);
    out[key]=fitWriting(raw[key],n);
  }
  out.summary=assembleColumn(out.summary,fitWriting(raw.clockNote||'',320),view.column);
  if(out.summary.length>6000)out.summary=assembleColumn(fitWriting(raw.summary,750),'',view.column);
  return out;
}
function draft(view){
  const top=view.stats[0];
  return {headline:'A day at the BARn',sub:top.player+' finished '+top.w+'–'+top.l+' across '+(top.w+top.l)+' games.',
    quip:'The rematch committee is already in session.',which:Number(view.date.slice(-2))%4,
    roast:'After '+view.gameCount+' games, the only unanimous call was “one more.”'};
}
async function prepare(date,create){
  const {ids,games,view}=await report(date);
  const scores=digest(games);
  if(create&&games.length){
    const copy=draft(view);
    await db.query(`INSERT INTO RecapReview(day,scores,copy) VALUES($1,$2,$3)
      ON CONFLICT(day) DO UPDATE SET scores=excluded.scores,copy=excluded.copy,artStarted=NULL,picture=NULL,version=RecapReview.version+1
      WHERE RecapReview.scores<>excluded.scores AND RecapReview.state='draft' RETURNING version`,[date,scores,JSON.stringify(copy)]);
  }
  const {rows:[review]}=await db.query('SELECT * FROM RecapReview WHERE day=$1',[date]);
  view.roast='';
  if(review?.scores===scores && review.state==='approved'){view.roast=review.copy.roast;view.summary=review.copy.summary||'';if(view.summary.includes('🏆 Unofficial awards')){view.awards=[];view.headline=review.copy.headline;}}
  return {view,ids,review,scores};
}
// Keep private image jobs short-lived and bound to the requesting admin.
const drawings=new Map();
async function desk(req,res,date,action){
  if(req.user.username?.toLowerCase()!=='cliff')return res.status(403).json({error:'Only Cliff can review recaps.'});
  if(action==='imageResult'){
    res.set('Cache-Control','no-store');
    const job=drawings.get(req.body.job);
    if(!job||job.uid!==req.user.uid||job.date!==date)return res.status(404).json({error:'Image preview expired.'});
    if(job.failed)return res.status(502).json({error:job.failed});
    return res.json(job.art?{art:job.art}:{pending:true});
  }
  const {view,ids,review:r,scores}=await prepare(date,true);
  res.set('Cache-Control','no-store');
  const stale=()=>res.status(409).json({error:'The draft, scores or recipients changed. Load the preview again.'});
  if(!r||!view.stats.length){
    if(action!=='preview')return stale();
    return res.json({...view,players:[],state:'No completed games'});
  }
  if(r.scores!==scores && r.state==='approved')return res.json({...view,players:[],state:'Already approved · scores changed'});
  const loadEligible=async()=>(await db.query(`SELECT uid,username,xmin::text AS version FROM Users
    WHERE SmsOptIn AND DailyRecapPhone=PhoneNumber::text AND NULLIF(TRIM(PhoneNumber::text),'') IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM DailyRecapDelivery WHERE PlayDate=$1 AND PlayerId=uid::text) ORDER BY username`,[date])).rows;
  let eligible=await loadEligible();
  const played=new Set(view.stats.map(p=>ids.get(p.player)));
  const optional=eligible.filter(p=>!played.has(p.uid));
  let extras=optional.filter(p=>r.copy.extraIds?.includes(p.uid));

  const version=()=>digest([date,scores,r.version,eligible]);
  const step=r.copy.step||1;
  const now=new Date();
  const due=centralThree(date);
  const canSchedule=centralDate(now)===date&&now<due;
  if(r.state==='scheduled'&&!['preview','cancel'].includes(action))return stale();
  if(action==='cancel'&&r.state!=='scheduled')return stale();
  if(action!=='preview' && (req.body.version!==version()||(r.state==='approved'&&!['mockup','write','illustrate','additional'].includes(action))||(r.state==='skipped'?! (action==='restore'):action==='restore')))return stale();
  const {rows:[job]}=await db.query('SELECT stage,failure FROM RecapBuild WHERE day=$1',[date]);
  let building=r.state==='draft'&&(!!r.artstarted||['queued','working'].includes(job?.stage));
  if(building&&action!=='preview')return stale();
  if(action==='retryWriting'){
    if(!writerReady()||step!==1||r.state!=='draft'||r.copy.manual||job?.stage!=='failed')return stale();
    const queued=await db.query(`UPDATE RecapBuild SET stage='queued',attempts=0,revision=revision+1,started=now(),failure=NULL
      WHERE day=$1 AND stage='failed' AND EXISTS(SELECT 1 FROM RecapReview WHERE day=$1 AND version=$2 AND state='draft' AND scores=$3)
      RETURNING day`,[date,r.version,scores]);
    if(!queued.rows.length)return stale();
    void writeQueuedDraft().catch(e=>console.error('Retry job:',writerFailure(e)));
    return desk(req,res,date,'preview');
  }
  if(action==='recipients'){
    const picked=req.body.extraIds;
    if(step!==3||!Array.isArray(picked)||!picked.length||eligible.filter(p=>picked.includes(p.uid)).length!==picked.length)return stale();
    delete r.copy.held;
    r.copy.selected=picked;
    r.copy.step=4;
  }
  if(action==='back'){
    if(step<2||r.state!=='draft')return stale();
    r.copy.step=step-1;
    // Keep generated or selected artwork when returning to summary, including an unapproved preview.
    if(step===2){
      const c=req.body.copy;
      if(c && Number.isInteger(c.which) && c.which>=0 && c.which<=7){
        if(c.art && (typeof c.art!=='string' || c.art.length>=90000 || !/^data:image\/jpeg;base64,/.test(c.art)))return stale();
        r.copy.which=c.which;
        if(c.art){r.copy.art=c.art;delete r.copy.artError;}else delete r.copy.art;
        if(typeof c.scene==='string')r.copy.scene=c.scene.slice(0,350);
      }
      r.copy.artReady=true;
    }
  }
  if(action==='cancel'){r.copy.step=3;delete r.copy.held;}
  const chosen=eligible.filter(p=>r.copy.selected?r.copy.selected.includes(p.uid):played.has(p.uid));
  const players=chosen.map(p=>p.username);
  const previous=r.copy;
  let message='';
  if(action==='write'||action==='illustrate'){
    const {notes='',target='',tone='friendly',previous='',scene=''}=req.body;
    if(![notes,target,previous,scene].every(v=>typeof v==='string'&&v.length<=600)||!['friendly','hard','normal'].includes(tone))return stale();
    try{
      if(action==='write'&&writerReady())return res.json(await writeDay(view,notes,target,tone,previous));
      if(action==='illustrate'&&process.env.OPENAI_API_KEY&&process.env.RECAP_AI_ART==='1'&&scene.trim()){
        const id=digest([req.user.uid,date,scene]);
        const current=drawings.get(id);
        if(current&&!current.failed&&!current.art)return res.json({job:id});
        const job={uid:req.user.uid,date};
        drawings.set(id,job);
        setTimeout(()=>{if(drawings.get(id)===job)drawings.delete(id)},240000).unref();
        cover.art(scene.slice(0,350),cover.shirtNames(view,scene)).then(image=>{
          job.art='data:image/png;base64,'+image.toString('base64');
        }).catch(e=>{job.failed=/^Image provider [0-9]{3}$/.test(e.message)?e.message:'Artwork generation failed. Your recap is unchanged.'});
        return res.json({job:id});
      }
      return res.status(403).json({error:'AI generation is not enabled.'});
    }catch(e){
      const reason=action==='write'?writerFailure(e):/^Image provider [0-9]{3}$/.test(e.message)?e.message:'Artwork generation failed';
      return res.status(502).json({error:'Generation failed ('+reason+'). Your current draft is unchanged.'});
    }
  }
  if(['summary','artwork','save','mockup'].includes(action)){
    if(action==='summary'&&step!==1||action==='artwork'&&step!==2||action==='save'&&step!==1)return stale();
    const c=req.body.copy;
    if(!c||!Number.isInteger(c.which)||c.which<0||c.which>7||Object.entries({headline:65,sub:110,quip:110,roast:600}).some(([k,n])=>typeof c[k]!=='string'||c[k].length>n)||!c.headline.trim())
      return res.status(400).json({error:'Check the headline and caption lengths.'});
    // Only Step 1 can change clips. Carry them forward unchanged through artwork,
    // scheduling and retries, including clients without the optional field.
    let highlightLinks;
    try {
      const source=(action==='summary'||action==='save') && c.highlightLinks!==undefined ? c.highlightLinks : previous.highlightLinks;
      highlightLinks=(await recapHighlights).cleanHighlights(source);
    } catch (e) { return res.status(400).json({error:e.message}); }
    r.copy={manual:true,highlightLinks,extraIds:extras.map(p=>p.uid),headline:c.headline,sub:c.sub,quip:c.quip,roast:c.roast,which:c.which};
    // Keep the operator’s previously reviewed selection when they return to
    // change a clip. The eligibility query still excludes expired opt-ins.
    if(Array.isArray(previous.selected))r.copy.selected=previous.selected;
    for(const [key,n] of Object.entries({summary:6000,notes:500,scene:350,target:80})){
      if(typeof c[key]==='string')r.copy[key]=c[key].slice(0,n);
    }
    if(c.art && typeof c.art==='string' && c.art.length<90000 && /^data:image\/jpeg;base64,/.test(c.art))r.copy.art=c.art;
    if(action==='summary'||action==='save'){
      if(!r.copy.art && previous.art)r.copy.art=previous.art;
      if(previous.artReady||r.copy.art)r.copy.artReady=true;
    }else if(action==='artwork')r.copy.artReady=true;
  }
  if(action==='summary'){
    r.copy.step=2;
    r.copy.scene=r.copy.scene?.trim()||[r.copy.headline,r.copy.sub,r.copy.quip,r.copy.roast].join(' ').slice(0,350);
    building=!r.copy.artReady&&!r.copy.art&&!!process.env.OPENAI_API_KEY&&process.env.RECAP_AI_ART==='1';
  }
  if(action==='artwork'){
    for(const key of ['headline','sub','quip','summary','roast'])if((previous[key]||'')!==(r.copy[key]||''))return stale();
    r.copy.step=3;
  }
  if(action==='restore'&&r.scores!==scores)r.copy=draft(view);


  view.roast=r.copy.roast;
  view.summary=r.copy.summary||'';
  if(action==='mockup'){
    const sample=await cover.render({...view,review:r.copy});
    return res.json({imageHash:digest(sample.toString('base64')),image:'data:image/jpeg;base64,'+sample.toString('base64')});
  }
  const jpg=r.picture&&!(action==='back'&&step===3)?Buffer.from(r.picture):await cover.render({...view,review:r.copy});
  const mediaStatus=await pictureStatus();
  const listKey=list=>digest([date,scores,r.version,list]);
  if(action==='additional'){
    const picked=req.body.extraIds;
    if(r.state!=='approved'||!r.picture||req.body.confirm!==true||!Array.isArray(picked)||!picked.length||
      req.body.listKey!==listKey(eligible)||req.body.imageHash!==digest(jpg.toString('base64'))||!baseURL()?.startsWith('https://'))return stale();
    const selected=eligible.filter(p=>picked.includes(p.uid));
    if(selected.length!==picked.length||JSON.stringify(req.body.names)!==JSON.stringify(selected.map(p=>p.username)))return stale();
    const count=await deliver(date,baseURL(),{ids,view:{...view,jpg}},new Set(selected.map(p=>p.username)),selected.filter(p=>!played.has(p.uid)),selected);
    message='Sent '+count+' of '+selected.length+' additional texts. Check the text log for details.';
  }
  if(action==='artwork'&&req.body.imageHash!==digest(jpg.toString('base64')))return stale();
  if(action==='schedule'&&(!canSchedule||new Date()>=due))return res.status(409).json({error:'3 PM Central is unavailable for this date. Choose Send now.'});
  if(['send','schedule','test'].includes(action)){
    if(action!=='test'&&(step!==4||r.state!=='draft'||!r.picture||chosen.length!==r.copy.selected?.length))return stale();
    if(req.body.confirm!==true||req.body.imageHash!==digest(jpg.toString('base64'))||!baseURL()?.startsWith('https://'))return stale();
    if(action==='test'){
      const {rows:[cliff]}=await db.query("SELECT uid,username,phonenumber,smsoptin FROM Users WHERE lower(username)='cliff' AND uid=$1 AND smsoptin AND phonenumber IS NOT NULL",[req.user.uid]);
      if(!cliff)return res.status(403).json({error:'Enable texts to your own phone first.'});
      message='Test to Cliff: '+await sendSmsToUser(cliff,'BARn Boys private test '+date+' '+new URL('/admin#recap',baseURL())+' Reply STOP to opt out.',{kind:'recap_test',mediaUrl:await picture({...view,jpg},baseURL())});
    }else if(!players.length||JSON.stringify(players)!==JSON.stringify(req.body.players))return stale();
  }
  if(['summary','artwork','back','cancel','recipients','save','skip','restore','send','schedule'].includes(action)){
    const state=action==='send'?'approved':action==='schedule'?'scheduled':action==='skip'?'skipped':'draft';
    const freeze=r.copy.step>=3||state==='approved';
    const saved=await db.query(`UPDATE RecapReview SET state=$3,copy=$4,version=version+1,picture=$5,scores=$6,
      sendAt=$7,audience=$8,artStarted=CASE WHEN $9 THEN now() ELSE NULL END
      WHERE day=$1 AND version=$2 RETURNING version,artStarted`,[date,r.version,state,JSON.stringify(r.copy),freeze?jpg:null,scores,
        state==='scheduled'?due:null,state==='scheduled'?JSON.stringify(chosen):null,action==='summary'&&building]);
    if(!saved.rows.length)return stale();
    r.version=saved.rows[0].version;
    r.state=state;
    r.artstarted=saved.rows[0].artstarted;
    if(action==='summary'&&building)makeArtwork(date,r.version,view,r.copy).catch(e=>console.error('Artwork:',e.name));
    if(action==='send'){
      const count=await deliver(date,baseURL(),{ids,view:{...view,jpg}},new Set(players),chosen.filter(p=>!played.has(p.uid)),chosen);
      message='Sent '+count+' of '+players.length+'. Check the text log for delivery details.';
    }
  }
  const imageHash=digest(jpg.toString('base64'));
  const reviewCode=digest([version(),imageHash,r.copy.summary||'',r.copy.roast,players,...(r.copy.highlightLinks||[])]).slice(0,10).toUpperCase();
  let followup={};
  if(r.state==='approved'){
    const remaining=action==='send'||action==='additional'?await loadEligible():eligible;
    const {rows:history}=await db.query(`SELECT COALESCE(u.username,'Former player') AS username,d.state
      FROM DailyRecapDelivery d LEFT JOIN Users u ON u.uid::text=d.playerid
      WHERE d.playdate=$1 ORDER BY d.claimedat,u.username`,[date]);
    followup={history,listKey:listKey(remaining),remaining:remaining.map(({uid,username})=>({uid,username}))};
    eligible=remaining;
  }
  res.json({...view,...followup,step:r.copy.step||1,canSchedule,artPending:!!r.artstarted,
    choices:eligible.map(p=>({uid:p.uid,username:p.username,played:played.has(p.uid),selected:chosen.includes(p)})),
    optional:r.state==='draft'?optional.map(({uid,username})=>({uid,username,selected:extras.some(e=>e.uid===uid)})):[],reviewCode,building,buildStage:r.copy.manual?'edited':job?.stage,buildFailure:job?.failure,writer:writerReady(),artist:!!process.env.OPENAI_API_KEY&&process.env.RECAP_AI_ART==='1',mediaStatus,message,players:r.state==='approved'?[]:players,state:r.state,copy:r.copy,
    image:'data:image/jpeg;base64,'+jpg.toString('base64'),imageHash,version:version()});
}
const baseURL=()=>process.env.PUBLIC_BASE_URL||process.env.RENDER_EXTERNAL_URL;
// An admin records permission already obtained from the players. Never send from here.
async function subscriptions(req,res){
  const {action,selected,confirmed}=req.body;
  let changed=0;
  if(action==='subscribe'){
    if(confirmed!==true || !Array.isArray(selected) || !selected.length ||
      !selected.every(p=>p && Number.isSafeInteger(p.uid) && typeof p.version==='string' && /^\d+$/.test(p.version)))
      return res.status(400).json({error:'Select players and confirm their permission first.'});
    // Match the exact reviewed rows. Skip concurrent phone, consent and identity changes.
    const result=await db.query(`UPDATE Users u SET DailyRecapPhone=u.PhoneNumber::text,
      RecapConfirmedBy=$1, RecapConfirmedAt=NOW()
      FROM jsonb_to_recordset($2::jsonb) AS chosen(uid integer,version text)
      WHERE u.uid=chosen.uid AND u.xmin::text=chosen.version AND u.SmsOptIn
        AND NULLIF(TRIM(u.PhoneNumber),'') IS NOT NULL AND u.DailyRecapPhone IS NULL
        AND NOT u.RecapDeclined RETURNING u.uid`,[req.user.uid,JSON.stringify(selected)]);
    changed=result.rows.length;
  }
  const {rows}=await db.query(`SELECT uid,username,xmin::text AS version,
    CASE WHEN NOT SmsOptIn THEN 'Texts off'
      WHEN NULLIF(TRIM(PhoneNumber),'') IS NULL THEN 'No phone'
      WHEN DailyRecapPhone=PhoneNumber::text THEN 'Subscribed'
      WHEN RecapDeclined OR DailyRecapPhone IS NOT NULL THEN 'Self-service only'
      ELSE 'Available' END AS state
    FROM Users ORDER BY lower(username),uid`);
  res.set('Cache-Control','no-store').json({rows,changed});
}

function mount(app){
  cover.mount(app);
  app.get('/api/recap/cover',requireUser,async(req,res)=>{
    try{
      const date=req.query.date;
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date)))return res.sendStatus(400);
      const {review,scores}=await prepare(date,false);
      if(review?.state!=='approved'||review.scores!==scores)return res.sendStatus(404);
      const jpg=Buffer.from(review.picture);
      res.set('Cache-Control','no-store').json({image:'data:image/jpeg;base64,'+jpg.toString('base64')});
    }catch(e){res.sendStatus(503);}
  });
  app.post('/api/recap/admin',requireAdmin,async(req,res)=>{
    try{
      const {action,date=parts().ymd}=req.body;
      if(action==='subscriptions'||action==='subscribe')return await subscriptions(req,res);
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return res.status(400).json({error:'Invalid date'});
      if(!['preview','retryWriting','mockup','write','illustrate','imageResult','additional','summary','artwork','back','cancel','schedule','recipients','save','skip','restore','test','send'].includes(action))return res.status(400).json({error:'Unknown action'});
      return await desk(req,res,date,action);
    }catch(e){res.status(500).json({error:'Could not process recap. Check the text log before retrying.'});}
  });
  app.get('/api/recap',requireUser,async(req,res)=>{
    try{
      const date=req.query.date||parts().ymd;
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) return res.status(400).json({error:'Invalid date'});
      const {view,review,scores}=await prepare(date,false);
      const {rows:[user]}=await db.query(`SELECT SmsOptIn AND PhoneNumber IS NOT NULL AS eligible,
        COALESCE(SmsOptIn AND DailyRecapPhone=PhoneNumber::text,false) AS subscribed FROM Users WHERE UID=$1`,[req.user.uid]);
      const highlightLinks=(await recapHighlights).publishedHighlights(review,scores);
      res.set('Cache-Control','no-store').json({...view,...user,highlightLinks,enabled:false,published:review?.state==='approved'&&review.scores===scores});
    }catch(e){res.status(500).json({error:'Could not load recap'});}
  });
  app.put('/api/recap',requireUser,async(req,res)=>{
    try{
      if(typeof req.body?.subscribe!=='boolean')return res.status(400).json({error:'Select a preference'});
      const result=await db.query(`UPDATE Users SET RecapDeclined=NOT $2, RecapConfirmedBy=$1, RecapConfirmedAt=NOW(), DailyRecapPhone=CASE WHEN $2 THEN PhoneNumber::text ELSE NULL END
        WHERE UID=$1 AND (NOT $2 OR (SmsOptIn AND PhoneNumber IS NOT NULL)) RETURNING UID`,[req.user.uid,req.body.subscribe]);
      if(!result.rowCount)return res.status(409).json({error:'Check your phone settings'});
      res.json({subscribed:req.body.subscribe});
    }catch(e){res.status(500).json({error:'Could not save preference'});}
  });
}

// Only a successful end transition requests AI work. The job contains no SMS action.
async function closeSession(gid){
  const {rows:[ended]}=await db.query(`WITH ended AS (
    UPDATE Games SET Status='completed',EndedAt=NOW()
    WHERE GID=$1 AND Status='in_progress'
      AND NOT EXISTS(SELECT 1 FROM SubGames WHERE GID=$1 AND Status='in_progress')
    RETURNING GID,(GameTime AT TIME ZONE 'UTC' AT TIME ZONE $2)::date AS day
  ), requested AS (
    INSERT INTO RecapBuild(day) SELECT day FROM ended
    WHERE $3::boolean AND EXISTS(SELECT 1 FROM SubGames WHERE GID=$1 AND Status='completed')
    ON CONFLICT(day) DO UPDATE SET stage='queued',started=now(),attempts=0,revision=RecapBuild.revision+1
  ) SELECT gid,false AS queued,to_char(day,'YYYY-MM-DD') AS day FROM ended`,[gid,venueTz(),writerReady()]);
  if(ended){
    if(writerReady())tick().catch(e=>console.error('Private build:',e.name));
    else await prepare(ended.day,true).catch(e=>console.error('Draft preparation:',e.name));
  }
  return ended;
}

async function compactArt(scene,view){
  const sharp=require('sharp');
  const image=await cover.art(scene,cover.shirtNames(view,scene));
  for(const quality of [85,73,60,48,35,22]){
    const jpg=await sharp(image).resize(quality<48?780:1056).jpeg({quality,mozjpeg:true}).toBuffer();
    if(jpg.length<66500)return 'data:image/jpeg;base64,'+jpg.toString('base64');
  }
  throw Error('Illustration too large');
}

function centralDate(now){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
function centralThree(day){
  const noon=new Date(day+'T12:00:00Z');
  const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',hourCycle:'h23'}).format(noon));
  return new Date(noon.getTime()+(15-hour)*3600000);
}
async function makeArtwork(date,version,view,copy){
  try{
    copy.art=await compactArt(copy.scene,view);
    copy.artReady=true;
    delete copy.artError;
  }catch{copy.artError=true;}
  await db.query(`UPDATE RecapReview SET copy=$3,artStarted=NULL,version=version+1
    WHERE day=$1 AND version=$2 AND state='draft' AND artStarted IS NOT NULL`,[date,version,JSON.stringify(copy)]);
}
async function dispatch(now){
  const {rows}=await db.query(`SELECT to_char(day,'YYYY-MM-DD') AS date,version,scores,picture,audience,sendAt
    FROM RecapReview WHERE state='scheduled' AND sendAt<=$1 ORDER BY sendAt`,[now]);
  for(const r of rows){
    const {view,ids,games}=await report(r.date);
    const activeGame=await db.query(`SELECT 1 FROM Games WHERE status='in_progress' AND
      (GameTime AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago')::date=$1 LIMIT 1`,[r.date]);
    const ok=!activeGame.rows.length&&r.picture&&r.audience?.length&&digest(games)===r.scores&&baseURL()?.startsWith('https://')&&
      centralDate(now)===r.date&&now-new Date(r.sendat)<15*60000;
    const claimed=await db.query(`UPDATE RecapReview SET version=version+1,state=$3,sendAt=NULL,audience=NULL,
      copy=CASE WHEN $3='approved' THEN copy ELSE copy || '{"step":3,"held":true}'::jsonb END
      WHERE day=$1 AND version=$2 AND state='scheduled' RETURNING day`,[r.date,r.version,ok?'approved':'draft']);
    if(!ok||!claimed.rows.length)continue;
    const active=new Set(view.stats.map(p=>ids.get(p.player)));
    await deliver(r.date,baseURL(),{ids,view:{...view,jpg:Buffer.from(r.picture)}},
      new Set(r.audience.map(p=>p.username)),r.audience.filter(p=>!active.has(p.uid)),r.audience);
  }
}
async function tick(now=new Date()){
  await dispatch(now);
  await db.query(`UPDATE RecapReview SET artStarted=NULL,version=version+1,copy=copy||'{"artError":true}'::jsonb
    WHERE state='draft' AND artStarted<now()-interval '4 minutes'`);
  await writeQueuedDraft();
}
async function writeQueuedDraft(){
  if(!writerReady())return;
  const {rows:[job]}=await db.query(`UPDATE RecapBuild SET stage='working',started=now(),attempts=attempts+1
    WHERE day=(SELECT day FROM RecapBuild WHERE stage='queued' OR
      (stage='working' AND started<now()-interval '4 minutes') ORDER BY started LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING to_char(day,'YYYY-MM-DD') AS day,revision,attempts`);
  if(!job)return;
  const {day,revision,attempts}=job;
  const finish=(stage,reason=null)=>db.query('UPDATE RecapBuild SET stage=$3,failure=$5 WHERE day=$1 AND revision=$2 AND attempts=$4',[day,revision,stage,attempts,reason]);
  if(attempts>3)return finish('failed','Writing interrupted');
  try{
    const {review,view,scores}=await prepare(day,true);
    if(!view.stats.length||review?.state!=='draft'||review.scores!==scores)return finish('closed');
    if(review.copy.manual)return finish('edited');
    const text=await writeDay(view,'Spread the jokes around and pick the best story of the day.','','normal');
    const copy={...draft(view),...text};
    const {rows}=await db.query(`UPDATE RecapReview SET copy=$3,version=version+1
      WHERE day=$1 AND version=$2 AND state='draft' AND scores=$4 AND EXISTS
      (SELECT 1 FROM RecapBuild WHERE day=$1 AND revision=$5 AND attempts=$6 AND stage='working') RETURNING version`,
      [day,review.version,JSON.stringify(copy),scores,revision,attempts]);
    await finish(rows.length?'ready':'edited');
  }catch(e){
    const reason=writerFailure(e);
    console.warn('Private recap preparation failed:',day,attempts,reason);
    const retry=attempts<3&&!/insufficient_quota|invalid_api_key|model_not_found|Writer 40[013]/.test(reason);
    await finish(retry?'queued':'failed',reason);
  }
}
async function deliver(date,base,{ids,view},allowed,extras=[],reviewed=null){
  const recipients=[...view.stats.map(p=>({id:ids.get(p.player),name:p.player,stats:p})),
    ...extras.map(p=>({id:p.uid,name:p.username,stats:null}))].filter(p=>allowed.has(p.name)&&(!reviewed||reviewed.some(u=>u.uid===p.id)));
  let sent=0, mediaUrl;
  if(pictureStatus && process.env.SMS_DRY_RUN!=='1'){
    const selected=recipients.map(p=>p.id);
    const pending=await db.query(`SELECT 1 FROM Users u WHERE u.uid=ANY($1::int[]) AND u.SmsOptIn
      AND u.DailyRecapPhone=u.PhoneNumber::text AND NOT EXISTS
      (SELECT 1 FROM DailyRecapDelivery WHERE PlayDate=$2 AND PlayerId=u.uid::text) LIMIT 1`,[selected,date]);
    if(!pending.rows.length)return 0;
    mediaUrl=await picture(view,base);
  }
  for(const {id,stats:p} of recipients){
    const {rows:[user]}=await db.query(`WITH claimed AS (
        INSERT INTO DailyRecapDelivery(PlayDate,PlayerId,State)
        SELECT $1,UID::text,'claimed' FROM Users WHERE UID=$2 AND SmsOptIn AND DailyRecapPhone=PhoneNumber::text
        AND ($3::text IS NULL OR xmin::text=$3)
        ON CONFLICT DO NOTHING RETURNING PlayerId)
      SELECT uid,username,phonenumber,smsoptin FROM Users JOIN claimed ON uid::text=PlayerId`,[date,id,reviewed?.find(u=>u.uid===id)?.version??null]);
    if(!user)continue;
    const link=new URL('/history?recap='+date,base);
    const body=p?`BARn Boys: ${p.w}-${p.l} (${p.diff>0?'+':''}${p.diff}). ${p.barRank?`BAR ${p.bar.toFixed(1)} #${p.barRank}`:"BAR unranked (3 games min)"}. Full daily summary: ${link} Reply STOP to opt out.`:
      `BARn Boys: ${date} cover and full daily summary: ${link} Reply STOP to opt out.`;
    const status=await sendSmsToUser(user,body,{kind:'daily_recap',mediaUrl});
    if(status==='sent')sent++;
    await db.query('UPDATE DailyRecapDelivery SET State=$3 WHERE PlayDate=$1 AND PlayerId=$2',[date,String(id),status]);
  }
  return sent;
}

module.exports={init,mount,tick,highlights,closeSession,centralThree};
