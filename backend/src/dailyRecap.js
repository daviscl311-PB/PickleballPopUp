// Daily recap. No messaging until both the operator and the player enable it.
const db = require('./db');
const { requireUser } = require('./auth');
const { playerStats } = require('./stats');
const { sendSmsToUser } = require('./sms');
const { parts, venueTz } = require('./tz');

async function finishedGames(where, params) {
  const { rows } = await db.query(`
    SELECT sg.SGID AS sgid, sg.GID AS gid, sg.Team1Score AS s1, sg.Team2Score AS s2, sgp.Team AS team, u.Username AS username, u.UID AS uid
    FROM SubGames sg
    JOIN Games g ON g.GID = sg.GID
    JOIN SubGamePlayers sgp ON sgp.SGID = sg.SGID
    JOIN Users u ON u.UID = sgp.UID
    WHERE sg.Status = 'completed' AND ${where}
    ORDER BY g.GameTime, g.GID, sg.CreatedAt, sg.SGID, sgp.Seat NULLS LAST, u.Username
  `, params);
  const ids = new Map(), games = new Map();
  for (const r of rows) {
    ids.set(r.username, r.uid);
    if (!games.has(r.sgid)) games.set(r.sgid, { sgid: r.sgid, gid: r.gid, s1: r.s1, s2: r.s2, team1: [], team2: [] });
    games.get(r.sgid)[r.team === 1 ? "team1" : "team2"].push(r.username);
  }
  return { ids, games: [...games.values()].filter(g => g.team1.length && g.team2.length && Number.isInteger(g.s1) && Number.isInteger(g.s2) && g.s1 !== g.s2) };
}

function highlights(stats,games,date){
  if (!stats.length) return {headline:'No finished games yet.',roast:'',awards:[]};
  const ranked=[...stats].sort((a,b)=>b.w*(a.w+a.l)-a.w*(b.w+b.l)||b.diff-a.diff||b.w-a.w);
  const best=ranked[0], last=ranked[ranked.length-1];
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
  const jokes=[`${last.player} went ${last.w}-${last.l}. The paddle has requested separate representation.`,`${last.player} allowed ${last.pa} points. The visitors have voted to renew the hospitality program.`,`${last.player} finished ${last.w}-${last.l}. The highlight reel is available as a still photograph.`,`${last.player} put up ${last.pf} points. Unfortunately, the other side was keeping score too.`,`${last.player} went ${last.w}-${last.l}. Somewhere in the parking lot a perfectly good excuse is warming up.`];
  return {headline:`${best.player} leads at ${best.w}-${best.l} (${best.winPct}%). Games: ${games.length}. Players: ${stats.length}. Shutouts: ${games.filter(g=>!g.s1||!g.s2).length}.`,awards,roast:best.winPct===last.winPct?'Everybody tied on win percentage. An extraordinary amount of laundry for a draw.':jokes[(Number(date.slice(-2))+games.length)%jokes.length]};
}

function deliveryWindow(now){return now.h>=14 && now.h<20;}

async function report(date){
  const {ids,games}=await finishedGames("(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date = $2",[venueTz(),date]);
  const stats=playerStats(games);
  return {ids,view:{date,stats,...highlights(stats,games,date)}};
}

async function init(){
  await db.query(`ALTER TABLE Users ADD COLUMN IF NOT EXISTS DailyRecapPhone TEXT;
    CREATE TABLE IF NOT EXISTS DailyRecapDelivery (
      PlayDate DATE NOT NULL, PlayerId TEXT NOT NULL, State TEXT NOT NULL,
      ClaimedAt TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(PlayDate,PlayerId));
    CREATE OR REPLACE FUNCTION clear_daily_consent() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT NEW.SmsOptIn OR OLD.PhoneNumber IS DISTINCT FROM NEW.PhoneNumber THEN NEW.DailyRecapPhone := NULL; END IF;
      RETURN NEW;
    END; $$;
    DROP TRIGGER IF EXISTS reset_daily_optin ON Users;
    CREATE TRIGGER reset_daily_optin BEFORE UPDATE OF SmsOptIn, PhoneNumber ON Users FOR EACH ROW EXECUTE FUNCTION clear_daily_consent();`);
}

const enabled = ()=>process.env.DAILY_RECAP_ENABLED==='1';

function mount(app){
  app.get('/api/recap',requireUser,async(req,res)=>{
    try{
      const date=req.query.date||parts().ymd;
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) return res.status(400).json({error:'Invalid date'});
      const {view}=await report(date);
      const {rows:[user]}=await db.query(`SELECT SmsOptIn AND PhoneNumber IS NOT NULL AS eligible,
        COALESCE(SmsOptIn AND DailyRecapPhone=PhoneNumber::text,false) AS subscribed FROM Users WHERE UID=$1`,[req.user.uid]);
      res.set('Cache-Control','no-store').json({...view,...user,enabled:enabled()});
    }catch(e){res.status(500).json({error:'Could not load recap'});}
  });
  app.put('/api/recap',requireUser,async(req,res)=>{
    try{
      if(typeof req.body?.subscribe!=='boolean')return res.status(400).json({error:'Select a preference'});
      const result=await db.query(`UPDATE Users SET DailyRecapPhone=CASE WHEN $2 THEN PhoneNumber::text ELSE NULL END
        WHERE UID=$1 AND (NOT $2 OR (SmsOptIn AND PhoneNumber IS NOT NULL)) RETURNING UID`,[req.user.uid,req.body.subscribe]);
      if(!result.rowCount)return res.status(409).json({error:'Check your phone settings'});
      res.json({subscribed:req.body.subscribe});
    }catch(e){res.status(500).json({error:'Could not save preference'});}
  });
}

async function tick(now=new Date()){
  const local=parts(now);
  if(!enabled()||!deliveryWindow(local)||local.min%5!==0)return;
  const base=process.env.PUBLIC_BASE_URL||process.env.RENDER_EXTERNAL_URL;
  if(!base||!base.startsWith('https://'))return;
  const date=local.ymd;
  const {ids,view}=await report(date);
  for(const p of view.stats){
    const id=ids.get(p.player);
    const {rows:[user]}=await db.query(`WITH claimed AS (
        INSERT INTO DailyRecapDelivery(PlayDate,PlayerId,State)
        SELECT $1,UID::text,'claimed' FROM Users WHERE UID=$2 AND SmsOptIn AND DailyRecapPhone=PhoneNumber::text
        ON CONFLICT DO NOTHING RETURNING PlayerId)
      SELECT uid,username,phonenumber,smsoptin FROM Users JOIN claimed ON uid::text=PlayerId`,[date,id]);
    if(!user)continue;
    const link=new URL('/history?recap='+date,base);
    const body=`BARn Boys: You went ${p.w}-${p.l} (${p.diff>0?'+':''}${p.diff}). Stats, awards & roast: ${link} Reply STOP to opt out.`;
    const status=await sendSmsToUser(user,body,{kind:'daily_recap'});
    await db.query('UPDATE DailyRecapDelivery SET State=$3 WHERE PlayDate=$1 AND PlayerId=$2',[date,String(id),status]);
  }
}

module.exports={init,mount,tick,highlights,deliveryWindow};
