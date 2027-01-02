const express = require("express");
const crypto = require("crypto");
const db = require("../db");

const { requireUser, requireAdmin } = require("../auth");
const { playerStats, classify } = require("../stats");
const projections = require("../projections");
const {lineupHistoryScope} = require("./lineupHistory");
const {visionArchive, saveMark, prepareMarks} = require("./visionArchive");
const media = require("./visionMedia");
const { parts, venueTz } = require("../tz");

const router = express.Router();
router.use(media);

// Final scores: whole numbers 0-99 and never a tie (a tie used to be recorded as a Team B win, which corrupted the leaderboard).
function scoreError(a, b) {
  const x = Number(a), y = Number(b);
  if (a === "" || b === "" || a === null || b === null || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 99 || y > 99) return "Scores must be whole numbers from 0 to 99";
  if (x === y) return "A game cannot end in a tie. Play on until one team leads.";
  return null;
}

// A scoped, expiring credential lets up to six named cameras observe this event and report
// its recording acknowledgements. It cannot start/end games, change scores, or text players.
let visionTables;
function prepareVision(){
  return visionTables ||= db.query(`CREATE TABLE IF NOT EXISTS BarnVisionPair (
    gid integer PRIMARY KEY REFERENCES Games(gid) ON DELETE CASCADE,
    token_hash text NOT NULL, expires timestamptz NOT NULL, device text,
    seen timestamptz, state text NOT NULL DEFAULT 'waiting', label text, detail text,
    sgid integer, video_start bigint)`)
    .then(()=>db.query(`CREATE TABLE IF NOT EXISTS BarnVisionClips (
      clip text PRIMARY KEY, sgid integer NOT NULL REFERENCES SubGames(sgid) ON DELETE CASCADE,
      video_start bigint NOT NULL, status text NOT NULL, updated timestamptz NOT NULL DEFAULT now())`))
    .then(()=>db.query(`CREATE TABLE IF NOT EXISTS BarnVisionDevices (
      gid integer NOT NULL REFERENCES Games(gid) ON DELETE CASCADE, token_hash text NOT NULL,
      device text NOT NULL, name text NOT NULL DEFAULT 'Court camera', seen timestamptz NOT NULL DEFAULT now(),
      state text NOT NULL DEFAULT 'waiting', label text, detail text, sgid integer, video_start bigint,
      PRIMARY KEY(gid,token_hash,device))`))
    .then(()=>db.query("ALTER TABLE BarnVisionDevices ADD COLUMN IF NOT EXISTS transport text NOT NULL DEFAULT 'phone'"))
    .then(()=>db.query(`CREATE TABLE IF NOT EXISTS BarnVisionInvites (
      gid integer NOT NULL REFERENCES Games(gid) ON DELETE CASCADE,
      token_hash text NOT NULL, pair_hash text NOT NULL, expires timestamptz NOT NULL,
      PRIMARY KEY(gid,token_hash))`))
    .then(()=>db.query('ALTER TABLE BarnVisionClips ADD COLUMN IF NOT EXISTS device text'))
    .then(()=>db.query('ALTER TABLE BarnVisionClips ADD COLUMN IF NOT EXISTS camera_name text'))
    .then(()=>db.query('ALTER TABLE BarnVisionClips ADD COLUMN IF NOT EXISTS duration_ms integer, ADD COLUMN IF NOT EXISTS interrupted boolean NOT NULL DEFAULT false'))
    .then(()=>db.query('CREATE TABLE IF NOT EXISTS BarnScoreOnly (sgid integer PRIMARY KEY REFERENCES SubGames(sgid) ON DELETE CASCADE)'))
    .catch(e=>{visionTables=null;throw e});
}
const cameraTokenHash=s=>crypto.createHash('sha256').update(s).digest('hex');
const cameraHex=(s,n)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/i.test(s);
const visionId=v=>Number.isSafeInteger(Number(v))&&Number(v)>0&&Number(v)<=2147483647;
const cameraStates=['waiting','ready','recording','saving','error','offline'];
const cameraClipStates=['recording','local','uploading','verified','error'];
// Durable delivery receipts for Bluetooth highlight commands. A sent receipt
// means the bridge wrote the command, not that the camera verified the mark.
const markerUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
let djiHighlightTable;
function prepareDjiHighlights(){
  return djiHighlightTable ||= prepareMarkers().then(()=>db.query(`CREATE TABLE IF NOT EXISTS BarnVisionDjiHighlights (
    gid integer NOT NULL REFERENCES Games(gid) ON DELETE CASCADE,
    marker uuid NOT NULL REFERENCES CourtMarkers(marker) ON DELETE CASCADE,
    device text NOT NULL, status text NOT NULL, received timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(gid,marker,device))`)).catch(e=>{djiHighlightTable=null;throw e});
}
async function djiHighlights(id,device,b,sgid,videoStart){
  await prepareDjiHighlights();
  const accepted=[];
  if(Array.isArray(b.highlights)){
    for(const h of b.highlights.slice(0,20)){
      if(!h||!markerUuid(h.marker)||!['sent','missed','uncertain'].includes(h.status))continue;
      const {rows}=await db.query(`INSERT INTO BarnVisionDjiHighlights(gid,marker,device,status)
        SELECT g.gid,m.marker,$2,$4 FROM CourtMarkers m JOIN SubGames g ON g.sgid=m.sgid
        WHERE g.gid=$1 AND m.marker=$3
        ON CONFLICT(gid,marker,device) DO UPDATE SET status=BarnVisionDjiHighlights.status
        RETURNING marker::text`,[id,device,h.marker,h.status]);
      if(rows.length)accepted.push(h.marker);
    }
  }
  let markers=[];
  if(b.state==='recording'&&sgid&&videoStart){
    const {rows}=await db.query(`SELECT m.marker::text,m.sgid,m.player,m.kind,m.tapped::float8 AS tapped
      FROM CourtMarkers m JOIN SubGames g ON g.sgid=m.sgid
      WHERE g.gid=$1 AND m.sgid=$2 AND NOT m.removed AND m.tapped >= $3
      AND NOT EXISTS(SELECT 1 FROM BarnVisionDjiHighlights h WHERE h.gid=$1 AND h.device=$4 AND h.marker=m.marker)
      ORDER BY m.tapped,m.marker LIMIT 100`,[id,sgid,videoStart,device]);
    markers=rows;
  }
  return {markers,accepted};
}

// Registered before the ordinary authenticated mutation middleware: only the
// dedicated hashed pairing token is accepted, no normal account token is shared.
router.post('/:id/vision/device',(req,res)=>visionDevice(req,res,false));
// Authenticated host/admin controller: reuse the event's camera session, without resetting existing iPhones.
router.post('/:id/vision/dji-device',requireUser,hostOrAdmin,(req,res)=>visionDevice(req,res,true));
async function visionDevice(req,res,native=false){
  res.set('Cache-Control','private, no-store');
  const id=Number(req.params.id), token=req.get('x-barn-vision-token'), b=req.body||{};
  if(!visionId(id)||(!native&&!cameraHex(token,64))||!cameraHex(b.device,32)||!cameraStates.includes(b.state)||(native&&b.dji!==true))
    return res.status(401).json({error:'Use a valid camera pairing link.'});
  try{
    await prepareVision();
    let hash=native?null:cameraTokenHash(token);
    if(native){
      const {rows:[event]}=await db.query('SELECT status FROM Games WHERE gid=$1',[id]);
      if(!event)return res.status(404).json({error:'Session not found.'});
      const {rows:[existing]}=await db.query('SELECT token_hash,expires FROM BarnVisionPair WHERE gid=$1',[id]);
      if(!existing||Date.parse(existing.expires)<=Date.now()){
        if(event.status==='completed')return res.status(409).json({error:'Session is finished.'});
        await db.query(`INSERT INTO BarnVisionPair(gid,token_hash,expires,state) VALUES($1,$2,now()+interval '24 hours','waiting')
          ON CONFLICT(gid) DO UPDATE SET token_hash=excluded.token_hash,expires=excluded.expires,state='waiting',device=null,seen=null,label=null,detail=null,sgid=null,video_start=null
          WHERE BarnVisionPair.expires<=now()`,[id,cameraTokenHash(crypto.randomBytes(32).toString('hex'))]);
      }
      const {rows:[p]}=await db.query('SELECT token_hash FROM BarnVisionPair WHERE gid=$1 AND expires>now()',[id]);
      if(!p)return res.status(409).json({error:'Session camera connection expired.'});
      hash=p.token_hash;
    }
    // Keep the first camera as the scorebook clock. Serialize registration
    // on this event so simultaneous joins cannot exceed the six-camera limit.
    const name=String(b.name||'Court camera').trim().slice(0,40)||'Court camera';
    const pairing=await db.transaction(async tx=>{
      const {rows:[pair]}=await tx.query(`UPDATE BarnVisionPair p SET device=COALESCE(device,$3)
        WHERE gid=$1 AND expires>now() AND (token_hash=$2 OR EXISTS (
          SELECT 1 FROM BarnVisionInvites i WHERE i.gid=p.gid AND i.pair_hash=p.token_hash
          AND i.token_hash=$2 AND i.expires>now())) RETURNING device,token_hash`,[id,hash,b.device]);
      if(!pair)return null;
      const {rows:[registered]}=await tx.query(`INSERT INTO BarnVisionDevices(gid,token_hash,device,name,transport)
        SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM BarnVisionDevices WHERE gid=$1 AND token_hash=$2 AND device=$3)
        OR (SELECT count(*) FROM BarnVisionDevices WHERE gid=$1 AND token_hash=$2)<6
        ON CONFLICT(gid,token_hash,device) DO UPDATE SET name=excluded.name,transport=excluded.transport
        WHERE BarnVisionDevices.transport=excluded.transport OR excluded.transport='dji' RETURNING device`,
        [id,pair.token_hash,b.device,name,native?'dji':'phone']);
      return {pair,registered};
    });
    if(!pairing)return res.status(native?409:401).json({error:'Camera pairing expired. Re-pair from the event.'});
    const {pair,registered}=pairing;
    if(!registered)return res.status(409).json({error:'Camera slot unavailable. Check for six paired cameras or remove an offline camera.'});
    hash=pair.token_hash;
    const {rows:[event]}=await db.query('SELECT status FROM Games WHERE gid=$1',[id]);
    const games=await eventGames(id);
    const current=event?.status==='in_progress'?games.find(g=>g.status==='in_progress'):undefined;
    const opening=current?.opening?.confirmedAt?current.opening:null;
    let ack=null;
    if(b.clip){
      const c=b.clip;
      if(!cameraHex(c.id,32)||!visionId(c.sgid)||!cameraClipStates.includes(c.status)||
         !Number.isSafeInteger(c.startedAt)||Math.abs(Date.now()-c.startedAt)>36*3600000)
        return res.status(400).json({error:'Invalid camera recording acknowledgement.'});
      const {rows:[game]}=await db.query("SELECT sgid FROM SubGames WHERE gid=$1 AND sgid=$2 AND opening IS NOT NULL",[id,c.sgid]);
      if(!game)return res.status(409).json({error:'Recording is not linked to a confirmed game.'});
      // Never lose a verified acknowledgement to a late local/save status.
      await db.query(`INSERT INTO BarnVisionClips(clip,sgid,video_start,status,device,camera_name,duration_ms,interrupted) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(clip) DO UPDATE SET status=CASE WHEN BarnVisionClips.status='verified' THEN 'verified' ELSE excluded.status END,updated=now(),
          duration_ms=COALESCE(excluded.duration_ms,BarnVisionClips.duration_ms),
          interrupted=BarnVisionClips.interrupted OR excluded.interrupted
        WHERE BarnVisionClips.sgid=excluded.sgid AND BarnVisionClips.video_start=excluded.video_start AND (BarnVisionClips.device IS NULL OR BarnVisionClips.device=excluded.device)`,
        [c.id,c.sgid,c.startedAt,c.status,b.device,name,Number.isFinite(c.durationMs)&&c.durationMs>0&&c.durationMs<=129600000?Math.round(c.durationMs):null,c.interrupted===true]);
      ack=c.id+':'+c.status;
    }
    const sgid=visionId(b.sgid)&&games.some(g=>Number(g.sgid)===Number(b.sgid))?Number(b.sgid):null;
    const videoStart=sgid&&Number.isSafeInteger(b.startedAt)&&Math.abs(Date.now()-b.startedAt)<36*3600000?b.startedAt:null;
    const fields=[id,hash,b.device,b.state,String(b.label||'').slice(0,100),String(b.detail||'').slice(0,180),sgid,videoStart];
    await db.query(`UPDATE BarnVisionDevices SET seen=now(),state=$4,label=$5,detail=$6,sgid=$7,video_start=$8
      WHERE gid=$1 AND token_hash=$2 AND device=$3`,fields);
    await db.query(`UPDATE BarnVisionPair SET seen=now(),state=$4,label=$5,detail=$6,sgid=$7,video_start=$8
      WHERE gid=$1 AND token_hash=$2 AND device=$3`,fields);
    let dji;
    // Only a DJI controller opts in; existing iPhone recording heartbeats and
    // score entry stay independent even if the highlight database is unavailable.
    if(native)try{dji=await djiHighlights(id,b.device,b,sgid,videoStart)}catch(e){console.error('DJI highlights:',e.message);dji={unavailable:true,markers:[],accepted:[]}}
    res.json({now:Date.now(),eventStatus:event?.status||'completed',ack,primary:pair.device===b.device,...(dji?{dji}:{}),game:current?{
      sgid:Number(current.sgid),number:games.findIndex(g=>g.sgid===current.sgid)+1,
      team1:current.team1,team2:current.team2,opening,startedat:current.startedat
    }:null});
  }catch(e){console.error('BARn Vision device:',e.message);res.status(503).json({error:'Camera sync temporarily unavailable. Game controls are unaffected.'});}
}

// Every change (anything but GET) needs a signed-in user, and the acting username always comes from the login token,
// never from the request body, so nobody can act as the host or as another player by sending their name.
router.use((req, res, next) => {
  if (req.method === "GET") return next();
  requireUser(req, res, () => { req.body = { ...req.body, username: req.user.username }; next(); });
});

// Running a session (start it, start a game, end it) is for the event's host or a site admin, not any player.
async function hostOrAdmin(req, res, next) {
  if (req.user.isadmin) return next();
  const { rows } = await db.query("SELECT CreatedBy FROM Games WHERE GID = $1", [req.params.id]).catch(() => ({ rows: [] }));
  if (!rows[0]) return res.status(404).json({ error: "Game not found" });
  if ((rows[0].createdby || "").toLowerCase() !== req.user.username.toLowerCase()) return res.status(403).json({ error: "Only the host or an admin can do that" });
  next();
}

// A new phone gets its own link, never the existing event credential. Adding
// a camera, including after a native DJI, leaves all other devices untouched.
// Use a distinct endpoint so older deployments cannot mistake an add for reset.
router.post('/:id/vision/invite',hostOrAdmin,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  const id=Number(req.params.id);
  if(!visionId(id))return res.status(400).json({error:'Invalid event.'});
  try{
    await prepareVision();
    const token=crypto.randomBytes(32).toString('hex');
    const expires=await db.transaction(async tx=>{
      const {rows:[event]}=await tx.query('SELECT status FROM Games WHERE gid=$1 FOR UPDATE',[id]);
      if(!event||event.status==='completed')return null;
      await tx.query(`INSERT INTO BarnVisionPair(gid,token_hash,expires,state) VALUES($1,$2,now()+interval '24 hours','waiting')
        ON CONFLICT(gid) DO UPDATE SET token_hash=excluded.token_hash,expires=excluded.expires,state='waiting',
        device=null,seen=null,label=null,detail=null,sgid=null,video_start=null WHERE BarnVisionPair.expires<=now()`,
        [id,cameraTokenHash(crypto.randomBytes(32).toString('hex'))]);
      const {rows:[pair]}=await tx.query('SELECT token_hash,expires FROM BarnVisionPair WHERE gid=$1 FOR UPDATE',[id]);
      await tx.query('DELETE FROM BarnVisionInvites WHERE gid=$1 AND (expires<=now() OR pair_hash<>$2)',[id,pair.token_hash]);
      await tx.query('INSERT INTO BarnVisionInvites(gid,token_hash,pair_hash,expires) VALUES($1,$2,$3,$4)',
        [id,cameraTokenHash(token),pair.token_hash,pair.expires]);
      return pair.expires;
    });
    if(!expires)return res.status(409).json({error:'Choose a scheduled or active event.'});
    res.json({token,expiresIn:Math.max(0,Math.floor((Date.parse(expires)-Date.now())/1000))});
  }catch(e){res.status(503).json({error:'Could not make a new link. Existing cameras are unchanged.'});}
});

// Forget only a silent device, with no effect on previously saved clips.
router.post('/:id/vision/forget',hostOrAdmin,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  const id=Number(req.params.id),device=req.body?.device;
  if(!visionId(id)||!cameraHex(device,32))return res.status(400).json({error:'Invalid camera.'});
  try{
    await prepareVision();
    const removed=await db.transaction(async tx=>{
      const {rows:[p]}=await tx.query('SELECT token_hash,device FROM BarnVisionPair WHERE gid=$1 FOR UPDATE',[id]);
      if(!p)return false;
      const {rowCount}=await tx.query(`DELETE FROM BarnVisionDevices WHERE gid=$1 AND token_hash=$2 AND device=$3
        AND seen<now()-interval '12 seconds'`,[id,p.token_hash,device]);
      if(!rowCount)return false;
      if(p.device===device){
        await tx.query(`UPDATE BarnVisionPair SET device=(SELECT device FROM BarnVisionDevices WHERE gid=$1 AND token_hash=$2
          ORDER BY (state<>'offline') DESC,seen DESC LIMIT 1),seen=null,state='waiting',label=null,detail=null,sgid=null,video_start=null
          WHERE gid=$1 AND token_hash=$2`,[id,p.token_hash]);
      }
      return true;
    });
    if(!removed)return res.status(409).json({error:'Disconnect this camera and wait 12 seconds before removing it.'});
    res.json({removed:true});
  }catch(e){res.status(503).json({error:'Could not remove camera.'});}
});

router.post('/:id/vision/pair',hostOrAdmin,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if(!visionId(req.params.id))return res.status(400).json({error:'Invalid event.'});
  try{
    await prepareVision();
    const {rows:[event]}=await db.query('SELECT status FROM Games WHERE gid=$1',[req.params.id]);
    if(!event||event.status==='completed')return res.status(409).json({error:'Choose a scheduled or active event.'});
    const {rows:[old]}=await db.query('SELECT seen,state FROM BarnVisionPair WHERE gid=$1',[req.params.id]);
    const {rows:[busy]}=await db.query(`SELECT 1 FROM BarnVisionDevices d JOIN BarnVisionPair p USING(gid)
      WHERE d.gid=$1 AND d.token_hash=p.token_hash AND p.expires>now()
      AND d.seen>now()-interval '15 seconds' AND d.state IN ('recording','saving') LIMIT 1`,[req.params.id]);
    if(busy||(old?.seen&&Date.now()-Date.parse(old.seen)<15000&&['recording','saving'].includes(old.state)))
      return res.status(409).json({error:'Stop the current camera recording before re-pairing.'});
    const token=crypto.randomBytes(32).toString('hex');
    await db.query(`INSERT INTO BarnVisionPair(gid,token_hash,expires,state) VALUES($1,$2,now()+interval '24 hours','waiting')
      ON CONFLICT(gid) DO UPDATE SET token_hash=excluded.token_hash,expires=excluded.expires,state='waiting',
        device=null,seen=null,label=null,detail=null,sgid=null,video_start=null`,[req.params.id,cameraTokenHash(token)]);
    res.json({token,expiresIn:86400});
  }catch(e){console.error('BARn Vision pairing:',e.message);res.status(503).json({error:'Could not pair camera. Scorekeeping is unaffected.'});}
});
// Coverage is separate from scoring. A later upload always takes precedence.
router.put('/:id/vision/score-only/:sgid',hostOrAdmin,async(req,res)=>{
  const {id,sgid}=req.params;
  if(!visionId(id)||!visionId(sgid)||typeof req.body.value!=='boolean')return res.status(400).json({error:'Choose a completed game.'});
  try {
    await prepareVision();
    if(req.body.value){
      const result=await db.query(`INSERT INTO BarnScoreOnly (sgid)
        SELECT sgid FROM SubGames WHERE gid=$1 AND sgid=$2 AND status IN ('completed','uncounted')
        AND NOT EXISTS(SELECT 1 FROM BarnVisionClips WHERE sgid=$2)
        ON CONFLICT(sgid) DO UPDATE SET sgid=excluded.sgid RETURNING sgid`,[id,sgid]);
      if(!result.rows.length)return res.status(409).json({error:'Check for a new recording and try again.'});
    }else await db.query('DELETE FROM BarnScoreOnly WHERE sgid=$2 AND EXISTS(SELECT 1 FROM SubGames WHERE gid=$1 AND sgid=$2)',[id,sgid]);
    res.json({scoreOnly:req.body.value});
  }catch{res.status(503).json({error:'Could not update footage status. Score unchanged.'});}
});
// Recording access is group-wide for established players. Invitations,
// event attendance and who tapped the marker don't grant browsing rights.
async function archiveMember(req,res,next){
  res.set('Cache-Control','private, no-store');
  try{
    if(!await media.isEstablished(req.user))
      return res.status(403).json({error:'Replays are available to admins and players who have finished a game.'});
    await prepareVision();
    await Promise.all([prepareMarkers(),media.prepareMedia(),prepareMarks(db)]);
    next();
  }catch{
    res.status(503).json({error:'The replay library is temporarily unavailable.'});
  }
}
router.get('/vision/archive',requireUser,archiveMember,async(req,res)=>{
  try {
    const [archive,assets]=await Promise.all([visionArchive(db,req.user),media.availableMedia(req.user)]);
    res.json({...archive,assets});
  } catch {
    res.status(503).json({error:'Could not load the replay archive.'});
  }
});
// The mutation middleware authenticates the actor before any personal write.
router.post('/vision/mark',archiveMember,async(req,res)=>{
  try {
    const mark=await saveMark(db,req.user.uid,req.body);
    if(!mark)return res.status(400).json({error:'Choose a valid game, rally, tag and player.'});
    res.json(mark);
  } catch {
    res.status(503).json({error:'Could not save this rally. Please try again.'});
  }
});
router.get('/:id/vision/status',requireUser,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if(!visionId(req.params.id))return res.status(400).json({error:'Invalid event.'});
  try{
    await prepareVision();
    const {rows:[p]}=await db.query('SELECT expires,seen,state,label,detail,sgid,video_start::float8 AS video_start,device,token_hash FROM BarnVisionPair WHERE gid=$1',[req.params.id]);
    const {rows:scoreOnly}=await db.query('SELECT sgid FROM BarnScoreOnly JOIN SubGames USING(sgid) WHERE gid=$1 AND NOT EXISTS(SELECT 1 FROM BarnVisionClips c WHERE c.sgid=SubGames.sgid)',[req.params.id]);
    const {rows:clips}=await db.query(`SELECT c.duration_ms,c.interrupted,c.clip,c.sgid,c.video_start::float8 AS video_start,c.status,c.camera_name
      FROM BarnVisionClips c JOIN SubGames s USING(sgid) WHERE s.gid=$1
      ORDER BY CASE WHEN c.device=$2 THEN 0 WHEN c.device IS NULL THEN 1 ELSE 2 END,c.video_start ASC,c.clip`,[req.params.id,p?.device||null]);
    const {rows:devices}=await db.query(`SELECT device,name,transport,seen,state,label,detail,sgid,video_start::float8 AS "videoStart"
      FROM BarnVisionDevices WHERE gid=$1 AND token_hash=$2 ORDER BY name,device`,[req.params.id,p?.token_hash||'']);
    const cameras=devices.map(d=>({...d,online:d.state!=='offline'&&Date.parse(p.expires)>Date.now()&&Date.now()-Date.parse(d.seen)<12000,
      removable:Date.now()-Date.parse(d.seen)>=12000,primary:d.device===p.device}));
    const online=!!p&&p.state!=='offline'&&Date.parse(p.expires)>Date.now()&&Date.now()-Date.parse(p.seen||0)<12000;
    res.json({paired:!!p&&Date.parse(p.expires)>Date.now(),online,state:online?p.state:'offline',
      label:online?p.label:'',detail:online?p.detail:'',sgid:online?p.sgid:null,videoStart:online?p.video_start:null,clips,cameras,scoreOnly:scoreOnly.map(r=>r.sgid),now:Date.now()});
  }catch(e){res.status(503).json({error:'Camera status unavailable.'});}
});

/* GET ALL EVENTS */
router.get("/", async (req, res) => {
  try {
    // With ?username=, hide events the player declined or was not selected for.
    const username = String(req.query.username || "").trim().toLowerCase();
    const { rows } = await db.query(
      `SELECT * FROM Games WHERE NOT EXISTS (
         SELECT 1 FROM GamePlayers JOIN Users ON Users.UID = GamePlayers.UID
         WHERE GamePlayers.GID = Games.GID AND LOWER(Users.Username) = $1
           AND GamePlayers.Status IN ('declined', 'not_selected'))
       ORDER BY GameTime DESC`,
      [username]
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* GET USERS */
router.get("/users", async (req, res) => {
  try {
    const { rows } = await db.query("SELECT Username FROM Users");
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* LEADERBOARD */
router.get("/leaderboard", async (req, res) => {
  try {
    // Optional date range (venue dates, both ends included). Either end may be left out; with neither it is all time.
    const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "") && !Number.isNaN(Date.parse(d));
    const from = isDate(req.query.from) ? req.query.from : null;
    const to = isDate(req.query.to) ? req.query.to : null;
    if (from && to && from > to) return res.status(400).json({ error: "The start date must be before the end date" });
    const day = "(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date";
    const { rows } = await db.query(`
      SELECT 
        Users.Username,
        COUNT(DISTINCT sgp.sgid) as "totalGames",
        SUM(CASE WHEN sgp.iswinner = true THEN 1 ELSE 0 END) as wins
      FROM Users
      JOIN SubGamePlayers sgp ON Users.UID = sgp.uid
      JOIN SubGames sg ON sgp.SGID = sg.SGID
      JOIN Games g ON sg.GID = g.GID
      WHERE g.Status = 'completed' AND sg.Status = 'completed'
        AND ($2::date IS NULL OR ${day} >= $2::date)
        AND ($3::date IS NULL OR ${day} <= $3::date)
      GROUP BY Users.UID, Users.Username
      HAVING COUNT(DISTINCT sgp.sgid) >= 20
      ORDER BY wins DESC
    `, [venueTz(), from, to]);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// A confirmed opening is a snapshot from the camera. The far team faces the other way.
function startsFor(p,a,b,s1,s2) {
  if (!p?.confirmedAt || !Array.isArray(a) || !Array.isArray(b) || ![1,2].includes(a.length) ||
      a.length!==b.length || new Set([...a,...b]).size!==a.length+b.length ||
      !fitsOpening(p,a,b) || scoreError(s1,s2)) return;
  return ['near','far'].flatMap(end=>p[end].flatMap((player,i)=>{
    if (player===null) return [];
    const right = end==='near' ? i===1 : i===0;
    const role = b.includes(player) ? 'receiving' : right || a.length===1 ? 'first' : 'partner';
    return [{player,role,side:right?'right':'left',box:end+(i?'Right':'Left')}];
  }));
}

function officialStats(games) {
  const rows = playerStats(games).map(r=>({...r,starts:{}}));
  const byName = new Map(rows.map(r=>[r.player,r]));
  for (const g of games) for (const {player,role,side,box} of g.starts || []) {
    const diff = role==='receiving' ? g.s2-g.s1 : g.s1-g.s2;
    const totals = byName.get(player).starts;
    for (const key of [role,side,box]) {
      const record = totals[key] ??= {n:0,w:0,diff:0};
      record.n++;
      if (diff>0) record.w++;
      record.diff+=diff;
    }
  }
  return rows;
}

// Finished games in play order (event time, then the order games were started), grouped with their teams.
async function finishedGames(where, params, includeUncounted = false) {
  const { rows } = await db.query(`
    SELECT sg.SGID AS sgid, sg.GID AS gid, sg.Team1Score AS s1, sg.Team2Score AS s2, sgp.Team AS team, u.Username AS username,
           sg.Status = 'completed' AS counted, sg.StartedAt, sg.EndedAt, sg.Opening, sg.Projection
    FROM SubGames sg
    JOIN Games g ON g.GID = sg.GID
    JOIN SubGamePlayers sgp ON sgp.SGID = sg.SGID
    JOIN Users u ON u.UID = sgp.UID
    WHERE (sg.Status = 'completed' OR ($${params.length + 1}::boolean AND sg.Status = 'uncounted')) AND ${where}
    ORDER BY g.GameTime, g.GID, sg.CreatedAt, sg.SGID, sgp.Seat NULLS LAST, u.Username
  `, [...params, includeUncounted]);
  const games = new Map();
  for (const r of rows) {
    if (!games.has(r.sgid)) games.set(r.sgid, { sgid: r.sgid, gid: r.gid, s1: r.s1, s2: r.s2, team1: [], team2: [],
      opening:r.opening, projection:r.projection, counted: r.counted, elapsedMs: r.startedat && r.endedat ? Math.max(0, r.endedat - r.startedat) : 0 });
    games.get(r.sgid)[r.team === 1 ? "team1" : "team2"].push(r.username);
  }
  return [...games.values()].map(({opening,...g})=>({
    ...g, starts:g.counted ? startsFor(opening,g.team1,g.team2,g.s1,g.s2) : undefined
  }));
}

// One chronological feed for all analytics. Keep phone, account and attendance data out.
async function analyticsGames(client=db,{lineupFor}={}){
    const {join,filter,params}=lineupHistoryScope(lineupFor);
    const {rows}=await client.query(`
      SELECT g.gid, to_char(g.gametime AT TIME ZONE 'UTC' AT TIME ZONE $1,'YYYY-MM-DD') AS day,
        sg.n, sg.opening,
        sg.team1score AS a, sg.team2score AS b,
        array_agg(u.username ORDER BY u.username) FILTER (WHERE p.team=1) AS leftside,
        array_agg(u.username ORDER BY u.username) FILTER (WHERE p.team=2) AS rightside
      FROM (
        SELECT *, row_number() OVER (PARTITION BY gid ORDER BY createdat, sgid)::int AS n
        FROM subgames WHERE status IN ('completed','uncounted')
      ) sg JOIN games g ON sg.gid=g.gid
      ${join}
      JOIN subgameplayers p ON p.sgid=sg.sgid JOIN users u ON u.uid=p.uid
      WHERE sg.status='completed' ${filter}
      GROUP BY g.gid,g.gametime,sg.n,sg.sgid,sg.createdat,sg.team1score,sg.team2score,sg.opening
      ORDER BY g.gametime,g.gid,sg.createdat,sg.sgid`,[venueTz(),...params]);
    return rows.map(({opening,...g})=>({...g,starts:startsFor(opening,g.leftside,g.rightside,g.a,g.b)}));
}
router.get('/analytics',requireUser,async(req,res)=>{
  try{
    const target=req.query.lineupFor;
    if(target!==undefined&&target!=='practice'&&(typeof target!=='string'||!/^\d+$/.test(target)||!visionId(target)))
      return res.status(400).json({error:'Invalid lineup event.'});
    const lineupFor=target===undefined?undefined:target==='practice'?null:Number(target);
    res.set('Cache-Control','private, no-store').json({today:parts().ymd,games:await analyticsGames(db,{lineupFor})});
  }catch(e){console.error(e);res.status(500).json({error:'Could not load player analytics'});}
});

/* RESULTS: sessions and combined player stats for a date range (venue dates, default this month) */
router.get("/results", async (req, res) => {
  try {
    const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "") && !Number.isNaN(Date.parse(d));
    const today = parts();
    const from = isDate(req.query.from) ? req.query.from : `${today.ymd.slice(0, 8)}01`;
    const to = isDate(req.query.to) ? req.query.to : today.ymd;
    if (from > to) return res.status(400).json({ error: "The start date must be before the end date" });

    const day = "(g.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date";
    const games = await finishedGames(`${day} BETWEEN $2 AND $3`, [venueTz(), from, to]);
    const { rows: sessions } = await db.query(`
      SELECT g.GID AS gid, g.Location AS location, g.GameTime AS gametime,
             COUNT(*)::int AS played, COUNT(*) FILTER (WHERE sg.Status = 'completed')::int AS games
      FROM Games g JOIN SubGames sg ON sg.GID = g.GID
      WHERE sg.Status IN ('completed','uncounted') AND ${day} BETWEEN $2 AND $3
      GROUP BY g.GID ORDER BY g.GameTime, g.GID
    `, [venueTz(), from, to]);
    const evaluated=projections.attach(games,await analyticsGames());
    res.json({ from, to, sessions, stats: officialStats(games), projectionStats:projections.summarize(evaluated) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* SESSION REPORT: numbered game results with their close/blowout/shutout class, and the session's player stats */
router.get("/:id/report", async (req, res) => {
  try {
    const { rows } = await db.query("SELECT GID AS gid, Location AS location, GameTime AS gametime, Status AS status FROM Games WHERE GID = $1", [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: "Event not found" });
    const all = await finishedGames("g.GID = $1", [req.params.id], true);
    const played = projections.attach(all,await analyticsGames()).map((g, i) => ({ ...g, n: i + 1, kind: g.counted ? classify(g.s1, g.s2) : null }));
    const games = played.filter(g => g.counted);
    // Session-only records ignore missing and tied scores. Official stats use counted games only.
    const sessionStats = games.length === played.length ? [] : playerStats(played.filter(g => !scoreError(g.s1, g.s2)));
    res.json({ ...rows[0], played, games, sessionStats, stats: officialStats(games), projectionStats:projections.summarize(games) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* HISTORY */
router.get("/history", async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT 
        Games.GID as gid,
        Games.Location as location,
        Games.GameTime as gametime,
        SubGames.SGID as sgid,
        SubGames.Team1Score as team1score,
        SubGames.Team2Score as team2score,
        SubGames.CreatedAt as createdat,
        sgp.IsWinner as iswinner,
        sgp.Team as team,
        Users.Username as username
      FROM Games
      JOIN SubGames ON Games.GID = SubGames.GID
      JOIN SubGamePlayers sgp ON SubGames.SGID = sgp.SGID
      JOIN Users ON sgp.UID = Users.UID
      WHERE Games.Status = 'completed' AND SubGames.Status = 'completed'
      ORDER BY SubGames.CreatedAt DESC
    `);

    const grouped = {};
    rows.forEach((row) => {
      const key = row.sgid;
      if (!grouped[key]) {
        grouped[key] = {
          sgid: row.sgid,
          gid: row.gid,
          location: row.location,
          time: row.createdat,
          team1score: row.team1score,
          team2score: row.team2score,
          players: [],
          winners: [],
        };
      }
      if (row.username) grouped[key].players.push(row.username);
      if (row.iswinner) grouped[key].winners.push(row.username);
    });

    res.json(Object.values(grouped));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* CREATE EVENT */
router.post("/", async (req, res) => {
  try {
    let { location, time, username } = req.body;
    if (typeof location !== "string" || !location.trim() || location.length > 100) return res.status(400).json({ error: "Location must be 1 to 100 characters" });
    if (typeof time !== "string" || Number.isNaN(new Date(time).getTime())) return res.status(400).json({ error: "Enter a valid date and time" });

    location = location.trim().toLowerCase();
    username = username?.trim().toLowerCase();

    const existing = await db.query(
      "SELECT * FROM Games WHERE Location = $1 AND GameTime = $2",
      [location, time]
    );
    if (existing.rows.length > 0) return res.status(400).json({ error: "Event already exists!" });

    await db.query(
      "INSERT INTO Games (Location, GameTime, Status, CreatedBy) VALUES ($1, $2, 'scheduled', $3)",
      [location, time, username]
    );
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* GET PLAYERS FOR EVENT */
// Remote scream: an admin's phone bumps a counter per event and the big screen, which polls it, plays the sound.
// ponytail: kept in memory, so a restart resets it; screens play on any change, so they just re-sync.
const screams = new Map();
router.get("/:id/scream", (req, res) => res.json({ count: screams.get(req.params.id) || 0 }));
router.post("/:id/scream", requireAdmin, (req, res) => {
  const count = (screams.get(req.params.id) || 0) + 1;
  screams.set(req.params.id, count);
  res.json({ count });
});

// Keep the event roster and played games independent of availability for projections.
let rotationSchema;
function ensureRotation(){
  return rotationSchema ||= db.query(`CREATE TABLE IF NOT EXISTS RotationBreaks (
    gid integer REFERENCES Games(gid) ON DELETE CASCADE,
    uid integer REFERENCES Users(uid) ON DELETE CASCADE,
    PRIMARY KEY(gid,uid))`).then(()=>db.query(`CREATE TABLE IF NOT EXISTS RotationPlans (
    gid integer PRIMARY KEY REFERENCES Games(gid) ON DELETE CASCADE,
    plan jsonb NOT NULL DEFAULT '{}'::jsonb)`)).catch(e=>{rotationSchema=null;throw e});
}
router.post('/:id/rotation',hostOrAdmin,async(req,res)=>{
  const {away,previous,roster}=req.body;
  const gid=req.params.id;
  if(![away,previous,roster].every(a=>Array.isArray(a)&&a.every(x=>typeof x==='string'))||
     !away.every(n=>roster.includes(n)))return res.status(400).json({error:'Invalid rotation'});
  try{
    await ensureRotation();
    await db.transaction(async client=>{
      const {rows:[event]}=await client.query('SELECT status FROM Games WHERE gid=$1 FOR UPDATE',[gid]);
      if(!event||event.status==='completed')rejectLineup('This session has ended.',409);
      const {rows}=await client.query(`SELECT u.username,u.uid,b.uid IS NOT NULL AS away
        FROM GamePlayers p JOIN Users u ON u.uid=p.uid LEFT JOIN RotationBreaks b ON b.gid=p.gid AND b.uid=p.uid
        WHERE p.gid=$1 AND p.status IN ('joined','selected') FOR UPDATE OF p`,[gid]);
      const same=(list,expected)=>JSON.stringify(list.map(r=>r.username).sort())===JSON.stringify([...expected].sort());
      if(!same(rows,roster)||!same(rows.filter(r=>r.away),previous))rejectLineup('Roster changed. Cancel and reopen Reset lineup.',409);
      for(const row of rows){
        if(away.includes(row.username)===row.away)continue;
        await client.query(row.away?'DELETE FROM RotationBreaks WHERE gid=$1 AND uid=$2':
          'INSERT INTO RotationBreaks(gid,uid) VALUES ($1,$2) ON CONFLICT DO NOTHING',[gid,row.uid]);
      }
    });
    res.json({success:true});
  }catch(e){res.status(e.lineupStatus||500).json({error:e.lineupStatus?e.message:'Could not update rotation. Please retry.'})}
});

// Admin/host choices are shared across court screens, not saved as played games.
router.post('/:id/rotation-plan',hostOrAdmin,async(req,res)=>{
  if(!visionId(req.params.id))return res.status(400).json({error:'Invalid event.'});
  const {mode,deferred}=req.body;
  if(mode===undefined&&deferred===undefined||mode!==undefined&&!['balanced','variety'].includes(mode))
    return res.status(400).json({error:'Invalid lineup preference.'});
  try{
    await ensureRotation();
    await db.transaction(async client=>{
      const {rows:[event]}=await client.query('SELECT status FROM games WHERE gid=$1 FOR UPDATE',[req.params.id]);
      if(!event||event.status==='completed')rejectLineup('This session has ended.',409);
      const patch={};
      if(mode!==undefined)patch.mode=mode;
      if(deferred!==undefined){
        if(deferred===null)patch.deferred=null;
        else{
          const {team1,team2,after,rest}=deferred;
          if(![team1,team2].every(t=>Array.isArray(t)&&t.length===2&&t.every(n=>typeof n==='string'))||
              new Set([...team1,...team2]).size!==4||!Number.isInteger(after)||after<0||
              rest!=null&&(typeof rest!=='string'||![...team1,...team2].includes(rest)))rejectLineup('Invalid deferred matchup.');
          const {rows:[state]}=await client.query(`SELECT COUNT(*) FILTER (WHERE status IN ('completed','uncounted'))::int AS played,
              COUNT(*) FILTER (WHERE status='in_progress')::int AS active FROM subgames WHERE gid=$1`,[req.params.id]);
          if(state.active||state.played!==after)rejectLineup('The game changed. Refresh before moving a matchup.',409);
          const {rows:roster}=await client.query(`SELECT u.username FROM gameplayers p JOIN users u ON u.uid=p.uid
              LEFT JOIN rotationbreaks b ON p.gid=b.gid AND p.uid=b.uid
              WHERE p.gid=$1 AND p.status IN ('selected','joined') AND b.uid IS NULL`,[req.params.id]);
          if(![...team1,...team2].every(n=>roster.some(r=>r.username===n))||rest&&roster.length<5)
            rejectLineup('The roster changed or there are not enough players for a rest.',409);
          patch.deferred={team1,team2,after,...(rest?{rest}:{})};
        }
      }
      await client.query(`INSERT INTO rotationplans(gid,plan) VALUES ($1,$2::jsonb)
        ON CONFLICT (gid) DO UPDATE SET plan=rotationplans.plan||EXCLUDED.plan`,[req.params.id,JSON.stringify(patch)]);
    });
    res.json({success:true});
  }catch(e){res.status(e.lineupStatus||500).json({error:e.lineupStatus?e.message:'Could not update the lineup. Please retry.'})}
});
async function eventRoster(id) {
    await ensureRotation();
    const { rows } = await db.query(`
      SELECT Users.Username, EXISTS(SELECT 1 FROM RotationBreaks b WHERE b.gid=GamePlayers.gid AND b.uid=GamePlayers.uid) AS away,
        COALESCE(r.plan,'{}'::jsonb) AS rotation_plan
      FROM GamePlayers
      JOIN Users ON GamePlayers.UID = Users.UID
      LEFT JOIN RotationPlans r ON r.gid=GamePlayers.gid
      WHERE GamePlayers.GID = $1 AND GamePlayers.Status IN ('joined', 'selected')
    `, [id]);
    return rows;
}
router.get("/:id/players", async (req, res) => {
  try {
    res.json(await eventRoster(req.params.id));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* GET SUB-GAMES FOR EVENT */
async function eventGames(id) {
    const { rows } = await db.query(`
      SELECT 
        SubGames.SGID as sgid,
        SubGames.Team1Score as team1score,
        SubGames.Team2Score as team2score,
        SubGames.CreatedAt as createdat,
        SubGames.StartedAt as startedat,
        SubGames.EndedAt as endedat,
        SubGames.Status as status,
        SubGames.DurationMinutes as durationminutes,
        SubGames.Opening,
        sgp.Team as team,
        Users.Username as username
      FROM SubGames
      JOIN SubGamePlayers sgp ON SubGames.SGID = sgp.SGID
      JOIN Users ON sgp.UID = Users.UID
      WHERE SubGames.GID = $1
      ORDER BY SubGames.CreatedAt, SubGames.SGID, sgp.Seat NULLS LAST, Users.Username
    `, [id]);

    const grouped = {};
    rows.forEach((row) => {
      const key = row.sgid;
      if (!grouped[key]) {
        grouped[key] = {
          sgid: row.sgid,
          team1score: row.team1score,
          team2score: row.team2score,
          createdat: row.createdat,
          startedat: row.startedat,
          endedat: row.endedat,
          status: row.status,
          durationminutes: row.durationminutes,
          opening: row.opening,
          team1: [],
          team2: [],
        };
      }
      if (row.team === 1) grouped[key].team1.push(row.username);
      if (row.team === 2) grouped[key].team2.push(row.username);
    });

    for (const g of Object.values(grouped)) {
      if (g.opening && !fitsOpening(g.opening,g.team1,g.team2)) g.opening = null;
    }
    return Object.values(grouped).sort((a, b) => a.createdat - b.createdat || a.sgid - b.sgid);
}
router.get("/:id/subgames", async (req, res) => {
  try {
    res.json(await eventGames(req.params.id));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Public schedule preview. Run the same rotation as the court without exposing the analytics feed.
router.get('/:id/projection', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.sendStatus(404);
  try {
    const { rows: [event] } = await db.query(`
      SELECT status FROM games WHERE gid=$1 AND pollweek IS NOT NULL AND pollday IS NOT NULL
      AND EXISTS (SELECT 1 FROM gameplayers WHERE gid=$1 AND status='selected')`, [id]);
    if (!event) return res.status(404).json({error:'This day is no longer on the schedule.'});
    const status = event.status;
    const empty = {status, offset:0, active:null, rows:[], limited:false};
    if (status === 'completed') return res.json(empty);
    const [players, games] = await Promise.all([eventRoster(id), eventGames(id)]);
    const names = players.filter(p => !p.away).map(p => p.username).sort();
    const played = games.filter(g => g.status === 'completed' || g.status === 'uncounted');
    const current = games.find(g => g.status === 'in_progress');
    const active = current ? {team1:current.team1, team2:current.team2,
      rest:names.filter(n => !current.team1.includes(n) && !current.team2.includes(n))} : null;
    const state = {...empty, offset:played.length, active};
    if (names.length < 4) return res.json(state);
    const {project,rotationPlan} = await import('../../../frontend/src/pages/rotation.ts');
    const rows = project(names, active ? [...played,active] : played, await analyticsGames(db,{lineupFor:id}), id, 18, rotationPlan(players));
    res.json({...state, rows, limited:rows.some(row => row.limited)});
  } catch (e) {
    console.error('Schedule preview failed', e.message);
    res.status(500).json({error:'Could not load the lineup. Please try again.'});
  }
});

// The opening frame uses camera left/right, independent of the order used for scoring.
function fitsOpening(p,team1,team2) {
  const matches = (slots,team) => Array.isArray(slots) && slots.length === 2 &&
    slots.filter(n=>n!==null).length === team.length && team.every(n=>slots.includes(n));
  return [1,2].includes(p?.nearTeam) && matches(p.near,p.nearTeam===1?team1:team2) &&
    matches(p.far,p.nearTeam===1?team2:team1);
}
router.nextOpening = (p,g) => {
  if (!fitsOpening(p,g.team1,g.team2) || p.version !== (g.opening?.version ?? 0)) return null;
  return {nearTeam:p.nearTeam,near:p.near,far:p.far,version:p.version+1,confirmedAt:g.opening?.confirmedAt || new Date().toISOString()};
};

router.put("/:id/subgame/:sgid/opening", hostOrAdmin, async (req,res) => {
  try {
    const {id,sgid} = req.params;
    const saved = await db.transaction(async tx => {
      const {rows:[g]} = await tx.query("SELECT opening FROM SubGames WHERE gid=$1 AND sgid=$2 AND status='in_progress' FOR UPDATE",[id,sgid]);
      if (!g) rejectLineup("This game is no longer active.",409);
      if ((g.opening?.version ?? 0) !== req.body.version) rejectLineup("Positions changed on another device. Check the court again.",409);
      const {rows} = await tx.query("SELECT team,username FROM SubGamePlayers JOIN Users USING(uid) WHERE sgid=$1",[sgid]);
      const team = side => rows.filter(p=>p.team===side).map(p=>p.username);
      const opening = router.nextOpening(req.body,{...g,team1:team(1),team2:team(2)});
      if (!opening) rejectLineup("Use the current players on their own ends.");
      await tx.query("UPDATE SubGames SET opening=$1, StartedAt=CASE WHEN opening IS NULL OR StartedAt IS NULL THEN NOW() ELSE StartedAt END WHERE sgid=$2",[JSON.stringify(opening),sgid]);
      return opening;
    });
    res.json(saved);
  } catch(e) {
    if(e.lineupStatus) return res.status(e.lineupStatus).json({error:e.message});
    res.status(500).json({error:"Could not save starting positions. Try again."});
  }
});

/* RECORD SUB-GAME */
// Validate all four seats before touching the game. A failed replacement rolls back the whole edit.
function rejectLineup(message, status = 400) {
  throw Object.assign(new Error(message), { lineupStatus: status });
}
async function saveLineup(req, res, mode) {
  const { team1, team2, team1score, team2score } = req.body;
  try {
    if (![team1,team2].every(Array.isArray) || ![1,2].includes(team1.length) || team1.length !== team2.length)
      rejectLineup("Choose two per side for doubles or one per side for singles.");
    const names = [...team1,...team2];
    if (names.some(n => typeof n !== 'string' || !n.trim()) || new Set(names.map(n=>n.trim().toLowerCase())).size !== names.length)
      rejectLineup("Select a different player for each seat.");
    const duration = Number(req.body.durationMinutes ?? 15);
    if (mode === 'start' && (!Number.isInteger(duration) || duration < 1 || duration > 180)) rejectLineup("Duration must be 1-180 minutes");
    const uncounted = mode === 'uncounted';
    if (uncounted) {
      const scores = [team1score, team2score];
      if (!scores.every(s => s == null) && !scores.every(s => Number.isInteger(s) && s >= 0 && s <= 99))
        rejectLineup("Enter both scores from 0 to 99 or leave both blank.");
    } else if (mode !== 'start' && scoreError(team1score,team2score)) rejectLineup(scoreError(team1score,team2score));
    const sgid = await db.transaction(async client => {
      const ids = [], canonical=[];
      for (const name of names) {
        const {rows} = await client.query("SELECT UID,Username FROM Users WHERE lower(Username)=lower($1)",[name.trim()]);
        if (rows.length !== 1 || ids.includes(rows[0].uid)) rejectLineup("Unknown or duplicate player: "+name);
        ids.push(rows[0].uid);canonical.push(rows[0].username);
      }
      let id;
      if (mode === 'edit' || mode === 'end' || uncounted) {
        id=req.params.sgid;
        const {rows:[game]}=await client.query("SELECT * FROM SubGames WHERE SGID=$1 AND Status=$2 FOR UPDATE",[id,mode==='edit'?'completed':'in_progress']);
        if (!game) rejectLineup("Game status changed. Refresh before editing.",409);
        const old=req.body.original;
        if (old) {
          const {rows}=await client.query("SELECT Team,Username FROM SubGamePlayers JOIN Users USING(UID) WHERE SGID=$1",[id]);
          const same=(side,previous)=>JSON.stringify(rows.filter(p=>p.team===side).map(p=>p.username).sort())===JSON.stringify([...previous].sort());
          if (!same(1,old.team1)||!same(2,old.team2)||(mode==='edit'&&(old.s1!==game.team1score||old.s2!==game.team2score)))
            rejectLineup("Another edit was saved. Refresh the scorebook first.",409);
        }
        await client.query("UPDATE SubGames SET Team1Score=$1,Team2Score=$2,EndedAt=CASE WHEN Status='in_progress' THEN NOW() ELSE EndedAt END,Status=$4 WHERE SGID=$3",[team1score,team2score,id,uncounted?'uncounted':'completed']);
        // A change of players or serving team invalidates an old camera map. Seat reordering does not.
        if (game.opening && !fitsOpening(game.opening,team1,team2))
          await client.query("UPDATE SubGames SET opening=NULL WHERE sgid=$1",[id]);
        await client.query("DELETE FROM SubGamePlayers WHERE SGID=$1",[id]);
      } else {
        // Freeze odds before a game can have a score. Do not fabricate a saved prediction for a game entered later.
        let projection=null;
        if(mode==='start'&&team1.length===2){
          const {rows:[event]}=await client.query('SELECT gid,gametime FROM Games WHERE gid=$1',[req.params.id]);
          if(event)projection=projections.pregame(await analyticsGames(client,{lineupFor:Number(event.gid)}),canonical.slice(0,2),canonical.slice(2));
        }
        const {rows}= mode==='start'
          ? await client.query("INSERT INTO SubGames (GID,Status,DurationMinutes,Projection) VALUES ($1,'in_progress',$2,$3) RETURNING SGID",[req.params.id,duration,projection])
          : await client.query("INSERT INTO SubGames (GID,Status,Team1Score,Team2Score,EndedAt) VALUES ($1,'completed',$2,$3,NOW()) RETURNING SGID",[req.params.id,team1score,team2score]);
        id=rows[0].sgid;
      }
      for(const [i,uid] of ids.entries()){
        const first=i<team1.length;
        await client.query("INSERT INTO SubGamePlayers(SGID,UID,Team,Seat,IsWinner) VALUES ($1,$2,$3,$4,$5)",
          [id,uid,first?1:2,i%team1.length,(mode==='start'||uncounted)?null:first===(Number(team1score)>Number(team2score))]);
      }
      return id;
    });
    res.json({success:true,sgid:Number(sgid)});
  } catch(e) {
    if(e.lineupStatus) return res.status(e.lineupStatus).json({error:e.message});
    console.error('Game save failed',e.message);
    res.status(500).json({error:'Game could not be saved. Reload and try again.'});
  }
}

router.post("/:id/subgame", requireAdmin, async (req, res) => {
  return saveLineup(req,res,'create');
});

/* JOIN EVENT */
router.post("/:id/join", async (req, res) => {
  try {
    const username = req.body.username.trim().toLowerCase();
    const gameId = req.params.id;

    const { rows } = await db.query("SELECT * FROM Users WHERE LOWER(Username) = $1", [username]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: "User not found" });

    await db.query(
      `INSERT INTO GamePlayers (GID, UID) VALUES ($1, $2)
       ON CONFLICT (GID, UID) DO UPDATE SET Status = 'joined'
       WHERE GamePlayers.Status IN ('queued', 'invited', 'declined')`,
      [gameId, user.uid]
    );
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* LEAVE EVENT */
router.post("/:id/leave", async (req, res) => {
  try {
    const username = req.body.username.trim().toLowerCase();
    const gameId = req.params.id;

    const { rows } = await db.query("SELECT * FROM Users WHERE LOWER(Username) = $1", [username]);
    if (rows.length > 0) {
      await db.query("DELETE FROM GamePlayers WHERE GID = $1 AND UID = $2", [gameId, rows[0].uid]);
    }
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* DELETE EVENT */
router.post("/:id/delete", async (req, res) => {
  try {
    const username = req.body.username.trim().toLowerCase();
    const gameId = req.params.id;

    const { rows } = await db.query("SELECT * FROM Games WHERE GID = $1", [gameId]);
    if (rows.length === 0) return res.status(404).json({ error: "Game not found" });
    if ((rows[0].createdby || "").toLowerCase() !== username) return res.status(403).json({ error: "Not authorized" });

    await db.query("DELETE FROM GamePlayers WHERE GID = $1", [gameId]);
    await db.query("DELETE FROM Games WHERE GID = $1", [gameId]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ADD A PLAYER TO AN EVENT AT ANY TIME (before or during the session), with no text. */
router.post("/:id/addplayer", hostOrAdmin, async (req, res) => {
  try {
    const who = String(req.body.player || "").trim();
    const { rows: g } = await db.query("SELECT Status FROM Games WHERE GID = $1", [req.params.id]);
    if (g[0]?.status === "completed") return res.status(400).json({ error: "That session is over" });
    const { rows } = await db.query("SELECT UID AS uid, Username AS username FROM Users WHERE LOWER(Username) = LOWER($1)", [who]);
    if (!rows[0]) return res.status(404).json({ error: "User not found" });
    await db.query(
      `INSERT INTO GamePlayers (GID, UID, Status) VALUES ($1, $2, 'selected')
       ON CONFLICT (GID, UID) DO UPDATE SET Status = 'selected'`,
      [req.params.id, rows[0].uid]
    );
    res.json({ success: true, added: rows[0].username });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* REMOVE A PLAYER FROM AN EVENT, even after they were confirmed. Nobody is texted; the event just disappears for them. */
router.post("/:id/removeplayer", hostOrAdmin, async (req, res) => {
  try {
    const who = String(req.body.player || "").trim();
    const { rows } = await db.query("SELECT UID AS uid FROM Users WHERE LOWER(Username) = LOWER($1)", [who]);
    if (!rows[0]) return res.status(404).json({ error: "User not found" });
    await db.query("UPDATE GamePlayers SET Status = 'not_selected' WHERE GID = $1 AND UID = $2", [req.params.id, rows[0].uid]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* START SESSION */
router.post("/:id/start", hostOrAdmin, async (req, res) => {
  try {
    await db.query(
      "UPDATE Games SET Status = 'in_progress', StartedAt = NOW() WHERE GID = $1",
      [req.params.id]
    );
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* START SUB-GAME (teams only, no score yet) */
router.post("/:id/startgame", hostOrAdmin, async (req, res) => {
  return saveLineup(req,res,'start');
});

// Back out only an untouched setup. The guarded DELETE serializes with the
// row lock taken by /opening and score entry. A stale tap cannot undo play.
router.post("/:id/subgame/:sgid/back-out", hostOrAdmin, async (req, res) => {
  const { id, sgid } = req.params;
  if (![id, sgid].every(v => /^\d+$/.test(v) && visionId(v)))
    return res.status(400).json({ error: "Invalid event or game." });
  try {
    await Promise.all([prepareMarkers(), prepareVision()]);
    const { rows } = await db.query(`
      DELETE FROM SubGames AS draft
      WHERE draft.gid=$1 AND draft.sgid=$2 AND draft.status='in_progress'
        AND draft.opening IS NULL AND draft.startedat IS NULL AND draft.endedat IS NULL
        AND draft.team1score IS NULL AND draft.team2score IS NULL
        AND EXISTS (SELECT 1 FROM Games WHERE gid=$1 AND status='in_progress')
        AND NOT EXISTS (SELECT 1 FROM SubGamePlayers WHERE sgid=$2 AND iswinner IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM CourtMarkers WHERE sgid=$2)
        AND NOT EXISTS (SELECT 1 FROM BarnVisionClips WHERE sgid=$2)
      RETURNING draft.sgid`, [id, sgid]);
    if (!rows.length)
      return res.status(409).json({ error: "Game changed or already started. Check the court before trying again." });
    // The draft's four seats cascade. The roster and rotation plan are unchanged.
    res.json({ success: true, sgid: rows[0].sgid });
  } catch (e) {
    console.error("Back out failed", e.message);
    res.status(500).json({ error: "Could not back out. Refresh the court and try again." });
  }
});

// A separate endpoint prevents an older server from accidentally counting this game.
router.post("/subgame/:sgid/uncounted", requireAdmin, (req, res) => saveLineup(req, res, 'uncounted'));

/* END SUB-GAME (enter score, mark winners) */
router.post("/subgame/:sgid/end", requireAdmin, async (req, res) => {
  if (req.body.team1 || req.body.team2) return saveLineup(req,res,'end');
  try {
    const { team1score, team2score } = req.body;
    const sgid = req.params.sgid;

    const bad = scoreError(team1score, team2score);
    if (bad) return res.status(400).json({ error: bad });

    const team1wins = parseInt(team1score) > parseInt(team2score);

    // Only a game still in progress can be finished, so a double tap or a replay cannot overwrite a recorded score.
    const done = await db.query(
      "UPDATE SubGames SET Team1Score = $1, Team2Score = $2, Status = 'completed', EndedAt = NOW() WHERE SGID = $3 AND Status = 'in_progress' RETURNING SGID",
      [team1score, team2score, sgid]
    );
    if (!done.rows.length) return res.status(409).json({ error: "That game is already finished or does not exist" });
    await db.query("UPDATE SubGamePlayers SET IsWinner = $1 WHERE SGID = $2 AND Team = 1", [team1wins, sgid]);
    await db.query("UPDATE SubGamePlayers SET IsWinner = $1 WHERE SGID = $2 AND Team = 2", [!team1wins, sgid]);

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* CORRECT A FINISHED GAME'S SCORE (admins). Score and winners change in one statement; stats are computed from scores. */
router.put("/subgame/:sgid/score", requireAdmin, async (req, res) => {
  if (req.body.team1 || req.body.team2) return saveLineup(req,res,'edit');
  try {
    const { team1score, team2score } = req.body;
    const bad = scoreError(team1score, team2score);
    if (bad) return res.status(400).json({ error: bad });

    const { rows } = await db.query(`
      WITH sg AS (
        UPDATE SubGames SET Team1Score = $1, Team2Score = $2 WHERE SGID = $3 AND Status = 'completed' RETURNING SGID
      ), winners AS (
        UPDATE SubGamePlayers SET IsWinner = ((Team = 1) = $4) WHERE SGID IN (SELECT SGID FROM sg)
      )
      SELECT SGID FROM sg
    `, [Number(team1score), Number(team2score), req.params.sgid, Number(team1score) > Number(team2score)]);
    if (!rows.length) return res.status(404).json({ error: "No finished game with that number" });
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Change the official result without reopening the session or replaying its end actions.
router.put("/:id/subgame/:sgid/count", requireAdmin, async (req, res) => {
  const { id, sgid } = req.params;
  const { counted, team1score, team2score, original } = req.body;
  if (typeof counted !== 'boolean' || !Array.isArray(original?.team1) || !Array.isArray(original?.team2))
    return res.status(400).json({ error: 'Select a game and confirm its current result.' });
  if (counted && (![team1score, team2score].every(Number.isInteger) || scoreError(team1score, team2score)))
    return res.status(400).json({ error: 'Enter two different whole scores from 0 to 99.' });

  try {
    const result = await db.transaction(async client => {
      const stale = () => rejectLineup('This game changed. Refresh the event and check the result.', 409);
      const { rows: [game] } = await client.query(
        "SELECT sg.* FROM SubGames sg JOIN Games g USING (GID) WHERE sg.GID=$1 AND sg.SGID=$2 AND g.Status='completed' AND sg.Status=$3 FOR UPDATE",
        [id, sgid, counted ? 'uncounted' : 'completed']);
      if (!game || game.team1score !== original.s1 || game.team2score !== original.s2) stale();

      const { rows } = await client.query('SELECT Team, Username FROM SubGamePlayers JOIN Users USING (UID) WHERE SGID=$1', [sgid]);
      const names = side => rows.filter(p => p.team === side).map(p => p.username).sort();
      if (JSON.stringify([names(1), names(2)]) !== JSON.stringify([[...original.team1].sort(), [...original.team2].sort()])) stale();
      if (counted && (![1, 2].includes(original.team1.length) || original.team1.length !== original.team2.length))
        rejectLineup('Both teams need the same number of players.');

      const { rows: [saved] } = await client.query(
        'UPDATE SubGames SET Status=$2, Team1Score=$3, Team2Score=$4 WHERE SGID=$1 RETURNING SGID, Status, Team1Score, Team2Score',
        [sgid, counted ? 'completed' : 'uncounted', counted ? team1score : game.team1score, counted ? team2score : game.team2score]);
      const winner = counted ? (team1score > team2score ? 1 : 2) : null;
      await client.query('UPDATE SubGamePlayers SET IsWinner=(Team=$2::int) WHERE SGID=$1', [sgid, winner]);
      return saved;
    });
    res.json({ success: true, counted, ...result });
  } catch (e) {
    if (e.lineupStatus) return res.status(e.lineupStatus).json({ error: e.message });
    console.error('Game count update failed', e.message);
    res.status(500).json({ error: 'Could not update the game. Refresh and try again.' });
  }
});

/* END SESSION */
router.post("/:id/end", hostOrAdmin, async (req, res) => {
  try {
    const recap=require('../dailyRecap');
    const ended=await recap.closeSession(req.params.id);
    if(!ended)return res.status(409).json({error:'Session is not active or a game is still in progress. Refresh and finish any active game first.'});
    res.json({ success:true, recapQueued:ended.queued });
    if(ended.queued)recap.tick().catch(e=>console.error('Session recap:',e.message));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});


/* GET CHAT */
router.get("/:id/chat", async (req, res) => {
  try {
    const gameId = req.params.id;
    await db.query("INSERT INTO Conversations (CID) VALUES ($1) ON CONFLICT DO NOTHING", [gameId]);
    const { rows } = await db.query(`
      SELECT Messages.Content, Messages.SentAt, Users.Username
      FROM Messages
      JOIN Users ON Messages.SenderUID = Users.UID
      WHERE Messages.CID = $1
      ORDER BY Messages.SentAt ASC
    `, [gameId]);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* SEND CHAT */
router.post("/:id/chat", async (req, res) => {
  try {
    const { username, content } = req.body;
    const gameId = req.params.id;

    if (typeof content !== "string" || !content.trim()) return res.status(400).json({ error: "Empty message" });
    if (content.length > 1000) return res.status(400).json({ error: "Messages can be up to 1000 characters" });

    const { rows } = await db.query("SELECT UID AS uid FROM Users WHERE LOWER(Username) = $1", [username.toLowerCase()]);
    if (!rows[0]) return res.status(404).json({ error: "User not found" });

    await db.query("INSERT INTO Conversations (CID) VALUES ($1) ON CONFLICT DO NOTHING", [gameId]); // chat can be posted before it was ever opened
    await db.query(
      "INSERT INTO Messages (CID, SenderUID, Content) VALUES ($1, $2, $3)",
      [gameId, rows[0].uid, content.trim()]
    );
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

/* RESET */
router.delete("/reset", requireAdmin, async (req, res) => {
  try {
    await db.query("DELETE FROM SubGamePlayers");
    await db.query("DELETE FROM SubGames");
    await db.query("DELETE FROM GamePlayers");
    await db.query("DELETE FROM Games");
    await db.query("DELETE FROM Messages");
    await db.query("DELETE FROM Conversations");
    res.json({ message: "Reset complete" });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
// The callback has a fixed, registerable path. The browser checks the full
// random state and PKCE verifier before exchanging the short-lived code.
router.get('/spotify/callback', (req,res)=>{
  const {state,code}=req.query;
  const match=typeof state==='string' && /^(\d{1,10})\.([a-f0-9]{32})$/.exec(state);
  if(!match) return res.status(400).send('Invalid callback. Reopen Court Remote.');
  res.set('Cache-Control','no-store');
  res.redirect('/events/'+match[1]+'?remote=1#'+new URLSearchParams({
    state,code:typeof code==='string'?code:''
  }));
});

let markerTable;
function prepareMarkers(){
  return markerTable ||= db.query(`CREATE TABLE IF NOT EXISTS CourtMarkers (
    marker uuid PRIMARY KEY, sgid integer NOT NULL REFERENCES SubGames(sgid) ON DELETE CASCADE,
    author text NOT NULL, kind text NOT NULL, tapped bigint NOT NULL,
    video bigint, removed boolean NOT NULL DEFAULT false)`)
    .then(()=>db.query("ALTER TABLE CourtMarkers ADD COLUMN IF NOT EXISTS player text"))
    .catch(err=>{markerTable=null;throw err});
}
router.get('/:id/markers', requireUser, async(req,res)=>{
  try{
    await prepareMarkers();
    const {rows}=await db.query(`SELECT marker,m.sgid,m.player,kind,tapped::float8 AS tapped,
      video::float8 AS video,author=$2 AS mine FROM CourtMarkers m
      JOIN SubGames g ON g.sgid=m.sgid WHERE g.gid=$1 AND NOT removed
      ORDER BY tapped,marker`,[req.params.id,req.user.username]);
    res.set('Cache-Control','no-store').json({rows,now:Date.now()});
  }catch(e){res.status(500).json({error:'Could not load court markers'});}
});
router.post('/:id/markers',async(req,res)=>{
  const {marker,sgid,kind,tapped,video,removed,player=null}=req.body;
  if(player!==null && (typeof player!=='string'||!player.trim()||player.length>256))
    return res.status(400).json({error:'Invalid marker'});
  if(typeof marker!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(marker)||
     !Number.isSafeInteger(sgid)||!['Body Bag','Net Cord','Outburst','Great Rally','Winner','Replay'].includes(kind)||
     !Number.isSafeInteger(tapped)||tapped>Date.now()+15000||tapped<0||
     !(video===null||Number.isSafeInteger(video)&&video>=0&&video<=86400000)||typeof removed!=='boolean')
    return res.status(400).json({error:'Invalid marker'});
  try{
    await prepareMarkers();
    // A retry cannot create a duplicate or bring an undone tag back.
    const result=await db.query(`INSERT INTO CourtMarkers(marker,sgid,author,kind,tapped,video,removed,player)
      SELECT $1,sgid,$2,$3,$4::bigint,$5,$6,$9::text FROM SubGames

      WHERE gid=$7 AND sgid=$8 AND startedat IS NOT NULL
        AND ($9::text IS NULL OR EXISTS (
          SELECT 1 FROM SubGamePlayers p JOIN Users u ON u.uid=p.uid
          WHERE p.sgid=$8 AND u.username=$9::text
        ) OR ($6::boolean AND EXISTS (
          SELECT 1 FROM CourtMarkers old WHERE old.marker=$1 AND old.author=$2 AND old.sgid=$8
        )))
        AND to_timestamp($4::bigint/1000.0) BETWEEN startedat - interval '5 seconds'
        AND coalesce(endedat,now()) + interval '15 seconds'
      ON CONFLICT(marker) DO UPDATE SET removed=CourtMarkers.removed OR excluded.removed
      WHERE CourtMarkers.author=excluded.author AND CourtMarkers.sgid=excluded.sgid
      RETURNING marker`,[marker,req.user.username,kind,tapped,video,removed,req.params.id,sgid,player]);
    if(!result.rows.length)return res.status(409).json({error:'Check game time'});
    res.json({ok:true});
  }catch(e){res.status(500).json({error:'Could not save marker'});}
});
