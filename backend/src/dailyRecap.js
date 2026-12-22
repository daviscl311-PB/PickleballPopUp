// Daily recap. No messaging until both the operator and the player enable it.
const db = require('./db');
const { requireUser, requireAdmin } = require('./auth');
const { playerStats } = require('./stats');
const { sendSmsToUser,pictureStatus } = require('./sms');
const cover=require('./cover');
async function picture(view,base){
  if(!pictureStatus || process.env.SMS_DRY_RUN==='1')return null;
  const status=await pictureStatus();
  return status==='SMS link only'?null:cover.media(view,base);
}
const { parts, venueTz, addDays } = require('./tz');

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



const {stories,aiRoast}=require('./commentary');
async function report(date, detailed=false, regenerate=false, endedOnly=false){
  const {ids,games}=await finishedGames("(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date = $2"+(endedOnly?" AND g.Status='completed'":""),[venueTz(),date]);
  const stats=playerStats(games);
  const view={date,gameCount:games.length,stats,...highlights(stats,games,date)};
  if(detailed && stats.length){
    const {games:prior}=await finishedGames("(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date BETWEEN $2 AND $3",[venueTz(),addDays(date,-30),addDays(date,-1)]);
    const snapshot=JSON.stringify([games,prior]);
    const {rows:[saved]}=await db.query('SELECT * FROM DailyEdition WHERE PlayDate=$1 AND Snapshot=$2',[date,snapshot]);
    const edition=(saved?.edition||0)+(regenerate?1:0);
    const story=stories(stats,games,prior,edition);
    view.notes=story.notes;
    view.awards.push(...story.extra);
    view.roast=saved?.roast||story.roast;
    view.ai=!!saved?.ai; view.edited=!!saved;
    if(regenerate){
      const generated=await aiRoast(stats,edition).catch(()=>null);
      view.roast=generated||story.roast;
      view.ai=!!generated;
      await db.query(`INSERT INTO DailyEdition(PlayDate,Snapshot,Edition,Roast,AI) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(PlayDate) DO UPDATE SET Snapshot=excluded.Snapshot,Edition=excluded.Edition,Roast=excluded.Roast,AI=excluded.AI`,
        [date,snapshot,edition,view.roast,view.ai]);
    }
  }
  return {ids,view,games};
}

async function init(){
  await db.query(`ALTER TABLE Users ADD COLUMN IF NOT EXISTS DailyRecapPhone TEXT;
    ALTER TABLE Users ADD COLUMN IF NOT EXISTS RecapDeclined BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS RecapConfirmedBy INTEGER,
      ADD COLUMN IF NOT EXISTS RecapConfirmedAt TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS RecapCovers(edition TEXT PRIMARY KEY,token TEXT UNIQUE NOT NULL,picture BYTEA NOT NULL,
      expires TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '7 days');
    CREATE TABLE IF NOT EXISTS SessionRecapQueue(
      gid INTEGER PRIMARY KEY REFERENCES Games(GID) ON DELETE CASCADE,
      playdate DATE NOT NULL, queuedat TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS DailyEdition(PlayDate DATE PRIMARY KEY,Snapshot TEXT,Edition INT,Roast TEXT,AI BOOLEAN);
    CREATE TABLE IF NOT EXISTS DailyRecapDelivery (
      PlayDate DATE NOT NULL, PlayerId TEXT NOT NULL, State TEXT NOT NULL,
      ClaimedAt TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(PlayDate,PlayerId));
    CREATE OR REPLACE FUNCTION clear_daily_consent() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT NEW.SmsOptIn OR OLD.PhoneNumber IS DISTINCT FROM NEW.PhoneNumber THEN
        IF OLD.DailyRecapPhone IS NOT NULL THEN NEW.RecapDeclined := TRUE; END IF;
        NEW.DailyRecapPhone := NULL;
      END IF;
      RETURN NEW;
    END; $$;
    DROP TRIGGER IF EXISTS reset_daily_optin ON Users;
    CREATE TRIGGER reset_daily_optin BEFORE UPDATE OF SmsOptIn, PhoneNumber ON Users FOR EACH ROW EXECUTE FUNCTION clear_daily_consent();`);
}

const enabled = ()=>process.env.DAILY_RECAP_ENABLED==='1';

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
      const {view}=await report(date);
      if(!view.stats.length)return res.sendStatus(404);
      const jpg=(await cover.stored(view))?.picture||await cover.render(view);
      res.set('Cache-Control','no-store').json({image:'data:image/jpeg;base64,'+jpg.toString('base64')});
    }catch(e){res.sendStatus(503);}
  });
  app.post('/api/recap/admin',requireAdmin,async(req,res)=>{
    try{
      const {action,date=parts().ymd}=req.body;
      if(action==='subscriptions'||action==='subscribe')return await subscriptions(req,res);
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return res.status(400).json({error:'Invalid date'});
      if(!['preview','regenerate','test','send'].includes(action))return res.status(400).json({error:'Unknown action'});
      if(action==='send'&&(!enabled()||date!==parts().ymd||req.body.confirm!==true))return res.status(403).json({error:'Group delivery paused or date is not today'});
      const {ids,view}=await report(date,true,action==='regenerate');
      const {rows}=await db.query(`SELECT username FROM Users WHERE uid=ANY($1::int[]) AND SmsOptIn AND DailyRecapPhone=PhoneNumber::text
        AND NOT EXISTS(SELECT 1 FROM DailyRecapDelivery WHERE PlayDate=$2 AND PlayerId=uid::text) ORDER BY username`,[view.stats.map(p=>ids.get(p.player)),date]);
      let message='';
      if(action==='test'||action==='send'){
        if(!view.stats.length||!baseURL()?.startsWith('https://'))return res.status(400).json({error:'Check games and site URL'});
        if(action==='test'){
          if(req.body.confirm!==true)return res.status(400).json({error:'Confirm test first'});
          const {rows:[cliff]}=await db.query("SELECT uid,username,phonenumber,smsoptin FROM Users WHERE lower(username)='cliff' AND uid=$1 AND smsoptin AND phonenumber IS NOT NULL",[req.user.uid]);
          if(!cliff)return res.status(403).json({error:'Only Cliff can send a test to his own enabled phone.'});
          const status=await sendSmsToUser(cliff,'BARn Boys TEST only. '+date+' recap: '+new URL('/history?recap='+date,baseURL())+' Reply STOP to opt out.',{kind:'recap_test',mediaUrl:await picture(view,baseURL())});
          message='Test to Cliff: '+status;
        }else{
          if(JSON.stringify(req.body.players)!==JSON.stringify(rows.map(p=>p.username)))return res.status(409).json({error:'Recipients changed. Preview again.'});
          message='Sent: '+await deliver(date,baseURL(),{ids,view},new Set(rows.map(p=>p.username)));
        }
      }
      res.set('Cache-Control','no-store').json({...view,mediaStatus:await pictureStatus(),message,players:action==='send'?[]:rows.map(p=>p.username),canSend:enabled()&&date===parts().ymd,canTest:req.user.username.toLowerCase()==='cliff',aiReady:!!process.env.OPENAI_API_KEY});
    }catch(e){res.status(500).json({error:'Could not process recap. Check the text log before retrying.'});}
  });
  app.get('/api/recap',requireUser,async(req,res)=>{
    try{
      const date=req.query.date||parts().ymd;
      if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) return res.status(400).json({error:'Invalid date'});
      const {view}=await report(date,true);
      const {rows:[user]}=await db.query(`SELECT SmsOptIn AND PhoneNumber IS NOT NULL AS eligible,
        COALESCE(SmsOptIn AND DailyRecapPhone=PhoneNumber::text,false) AS subscribed FROM Users WHERE UID=$1`,[req.user.uid]);
      res.set('Cache-Control','no-store').json({...view,...user,enabled:enabled()});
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

// Record the close and enqueue atomically. Old sessions are never backfilled at startup.
async function closeSession(gid){
  const result=await db.query(`WITH ended AS (
    UPDATE Games SET Status='completed',EndedAt=NOW()
    WHERE GID=$1 AND Status='in_progress'
      AND NOT EXISTS(SELECT 1 FROM SubGames WHERE GID=$1 AND Status='in_progress')
    RETURNING GID,(GameTime AT TIME ZONE 'UTC' AT TIME ZONE $2)::date AS playdate
  ), queued AS (
    INSERT INTO SessionRecapQueue(gid,playdate)
    SELECT gid,playdate FROM ended WHERE $3::boolean AND EXISTS (
      SELECT 1 FROM SubGames WHERE GID=$1 AND Status='completed')
    ON CONFLICT DO NOTHING RETURNING gid
  ) SELECT ended.gid,queued.gid IS NOT NULL AS queued FROM ended LEFT JOIN queued USING(gid)`,
  [gid,venueTz(),enabled()]);
  return result.rows[0];
}

// Called immediately after End Session. The server timer only recovers interrupted work.
let running=false;
async function tick(){
  if(!enabled()||running)return;
  const base=baseURL();
  if(!base?.startsWith('https://'))return;
  running=true;
  try{
    const {rows}=await db.query(`SELECT gid,playdate FROM SessionRecapQueue
      WHERE queuedat > NOW()-INTERVAL '1 day' ORDER BY queuedat`);
    for(const job of rows){
      const date=job.playdate;
      const data=await report(date,false,false,true);
      const participants=new Set(data.games.filter(g=>g.gid===job.gid).flatMap(g=>[...g.team1,...g.team2]));
      if(participants.size){
        if(process.env.OPENAI_API_KEY){
          const current=await report(date,true);
          if(!current.view.edited)await report(date,true,true);
        }
        await deliver(date,base,data,participants);
      }
      await db.query('DELETE FROM SessionRecapQueue WHERE gid=$1',[job.gid]);
    }
  }finally{running=false;}
}
async function deliver(date,base,{ids,view},allowed){
  let sent=0, mediaUrl;
  if(pictureStatus && process.env.SMS_DRY_RUN!=='1'){
    const selected=view.stats.filter(p=>!allowed||allowed.has(p.player)).map(p=>ids.get(p.player));
    const pending=await db.query(`SELECT 1 FROM Users u WHERE u.uid=ANY($1::int[]) AND u.SmsOptIn
      AND u.DailyRecapPhone=u.PhoneNumber::text AND NOT EXISTS
      (SELECT 1 FROM DailyRecapDelivery WHERE PlayDate=$2 AND PlayerId=u.uid::text) LIMIT 1`,[selected,date]);
    if(!pending.rows.length)return 0;
    mediaUrl=await picture(view,base);
  }
  for(const p of view.stats){
    if(allowed&&!allowed.has(p.player))continue;
    const id=ids.get(p.player);
    const {rows:[user]}=await db.query(`WITH claimed AS (
        INSERT INTO DailyRecapDelivery(PlayDate,PlayerId,State)
        SELECT $1,UID::text,'claimed' FROM Users WHERE UID=$2 AND SmsOptIn AND DailyRecapPhone=PhoneNumber::text
        ON CONFLICT DO NOTHING RETURNING PlayerId)
      SELECT uid,username,phonenumber,smsoptin FROM Users JOIN claimed ON uid::text=PlayerId`,[date,id]);
    if(!user)continue;
    const link=new URL('/history?recap='+date,base);
    const body=`BARn Boys: You went ${p.w}-${p.l} (${p.diff>0?'+':''}${p.diff}). Cover & stats: ${link} Reply STOP to opt out.`;
    const status=await sendSmsToUser(user,body,{kind:'daily_recap',mediaUrl});
    if(status==='sent')sent++;
    await db.query('UPDATE DailyRecapDelivery SET State=$3 WHERE PlayDate=$1 AND PlayerId=$2',[date,String(id),status]);
  }
  return sent;
}

module.exports={init,mount,tick,highlights,closeSession};
