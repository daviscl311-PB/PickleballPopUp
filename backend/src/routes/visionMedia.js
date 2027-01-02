const express = require('express');
const crypto = require('node:crypto');
const { once } = require('node:events');
const db = require('../db');
const { requireUser, requireAdmin } = require('../auth');

const router = express.Router();
const chunkSize = 3 * 1024 * 1024;
const maxSize = 8 * 1024 ** 3;
const expiresIn = 1800;
const cookie = '__Secure-barn-video';
const cookieOptions = { path:'/api/games/vision/media', secure:true, httpOnly:true, sameSite:'strict' };
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const enrolled = uid => `EXISTS (
  SELECT 1 FROM SubGamePlayers sp JOIN SubGames sg ON sg.sgid=sp.sgid
  WHERE sp.uid=${uid} AND sg.status IN ('completed','uncounted')
)`;
const verified = (gid, asset) => `(${asset}='replay' OR EXISTS (
  SELECT 1 FROM BarnVisionClips c JOIN SubGames g ON c.sgid=g.sgid
  WHERE g.gid=${gid} AND c.clip=${asset} AND c.status='verified'
))`;

let tables;
function prepare() {
  return tables ||= db.query(`
    CREATE TABLE IF NOT EXISTS BarnVisionClips(
      clip text PRIMARY KEY, sgid integer NOT NULL REFERENCES SubGames(sgid) ON DELETE CASCADE,
      video_start bigint NOT NULL, status text NOT NULL, updated timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS BarnMediaSession(
      ticket text PRIMARY KEY, uid integer NOT NULL REFERENCES Users(uid) ON DELETE CASCADE,
      login_hash text NOT NULL, expires timestamptz NOT NULL);
    CREATE TABLE IF NOT EXISTS BarnMedia(
      gid integer REFERENCES Games(gid) ON DELETE CASCADE, asset text NOT NULL, file_id text NOT NULL,
      bytes bigint NOT NULL, mime text NOT NULL, complete boolean NOT NULL DEFAULT false, PRIMARY KEY (gid,asset));
    CREATE TABLE IF NOT EXISTS BarnMediaChunks(
      gid integer NOT NULL, asset text NOT NULL, part integer NOT NULL, checksum text NOT NULL,
      payload bytea NOT NULL, PRIMARY KEY(gid,asset,part),
      FOREIGN KEY (gid,asset) REFERENCES BarnMedia(gid,asset) ON DELETE CASCADE);
  `).catch(err=>{ tables=null; throw err; });
}

async function isEstablished(user) {
  if (!user?.uid) return false;
  if (user.isadmin) return true;
  const {rows}=await db.query(`SELECT 1 WHERE ${enrolled('$1')}`,[user.uid]);
  return rows.length>0;
}

async function canAccess(user, gid) {
  if (!user?.uid) return false;
  const {rows} = await db.query(`SELECT 1 FROM Games event WHERE event.gid=$1
    AND ($2::boolean OR ${enrolled('$3')})`,[gid,!!user.isadmin,user.uid]);
  return rows.length>0;
}

async function availableMedia(user) {
  if (!user?.uid) return [];
  await prepare();
  const {rows} = await db.query(`SELECT m.gid,m.asset,m.bytes::float8 AS size FROM BarnMedia m
    WHERE m.complete AND ($1::boolean OR ${enrolled('$2')}) AND ${verified('m.gid','m.asset')}`,
  [!!user.isadmin,user.uid]);
  return rows;
}

function readTicket(req) {
  const value = (req.get('cookie') || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='));
  return value && /^[0-9a-f]{64}$/.test(value.slice(cookie.length+1)) ? digest(value.slice(cookie.length+1)) : null;
}
function valid({gid,asset}) {
  return /^[1-9][0-9]{0,9}$/.test(gid) && +gid<=2147483647 &&
    /^(replay|[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(asset);
}
router.use(['/vision/media','/vision/upload'],(req,res,next)=>{
  res.set({'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'});
  if (['cross-site','same-site'].includes(req.get('sec-fetch-site'))) return res.sendStatus(403);
  next();
});

// Reserve room for the scorebook, future writes and PostgreSQL TOAST/index
// overhead, including unfinished uploads. Only lock when starting a new file.
async function fits(conn,total) {
  const capacity=Number(process.env.BARN_DB_CAPACITY_BYTES)||15_000_000_000;
  const {rows:[space]}=await conn.query(`SELECT pg_database_size(current_database())::float8 AS used,
    COALESCE(sum(m.bytes - COALESCE((
      SELECT sum(octet_length(c.payload)) FROM BarnMediaChunks c
      WHERE c.gid=m.gid AND c.asset=m.asset),0)),0)::float8 AS reserved
    FROM BarnMedia m WHERE NOT m.complete`);
  return space.used+1.07*(space.reserved+total)<=capacity*0.9;
}

// A scoped capability for <video> range requests. Only digests are stored.
// Recheck both the original login and current roster on every new request.
router.post('/vision/media/session',requireUser,async(req,res)=>{
  await prepare();
  const ticket=crypto.randomBytes(32).toString('hex');
  const bearer=req.get('authorization').replace(/^Bearer /,'');
  await db.query('DELETE FROM BarnMediaSession WHERE expires<=NOW() OR ticket=$1',[readTicket(req)]);
  if(!await isEstablished(req.user)){
    res.clearCookie(cookie,cookieOptions);
    return res.sendStatus(403);
  }
  await db.query(`INSERT INTO BarnMediaSession(ticket,uid,login_hash,expires)
    VALUES ($1,$2,$3,NOW()+($4::int * interval '1 second'))`,
    [digest(ticket),req.user.uid,digest(bearer),expiresIn]);
  res.cookie(cookie,ticket,{...cookieOptions,maxAge:expiresIn*1000}).json({ok:true,expiresIn});
});
router.delete('/vision/media/session',async(req,res)=>{
  res.clearCookie(cookie,cookieOptions);
  const ticket=readTicket(req);
  if (ticket) {
    await prepare();
    await db.query('DELETE FROM BarnMediaSession WHERE ticket=$1',[ticket]);
  }
  res.sendStatus(204);
});

function rangeFor(range,size) {
  if (range===undefined) return [0,size-1];
  const m=/^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!m || (!m[1]&&!m[2])) return;
  const start=m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
  const end=m[1]&&m[2] ? Math.min(Number(m[2]),size-1) : size-1;
  if (start<=end && start<size) return [start,end];
}
router.get('/vision/media/:gid/:asset',async(req,res)=>{
  const {gid,asset}=req.params, ticket=readTicket(req);
  if(!ticket) return res.sendStatus(401);
  if(!valid(req.params)) return res.sendStatus(404);
  await prepare();
  const {rows:[viewer]}=await db.query(`SELECT u.uid,u.isadmin
    FROM BarnMediaSession access JOIN Users u ON u.uid=access.uid
    JOIN Sessions s ON s.uid=u.uid AND encode(sha256(convert_to(s.token,'UTF8')),'hex')=access.login_hash
    WHERE access.ticket=$1 AND access.expires>NOW()
      AND s.createdat>NOW()-interval '30 days'`,[ticket]);
  if (!viewer) return res.sendStatus(401);
  if (!await canAccess(viewer,gid)) return res.sendStatus(403);
  const {rows:[meta]}=await db.query(`SELECT m.bytes,m.mime FROM BarnMedia m
    WHERE m.gid=$1 AND m.asset=$2 AND m.complete AND ${verified('m.gid','m.asset')}`,[gid,asset]);
  if (!meta) return res.sendStatus(404);
  const size=Number(meta.bytes),range=req.get('range'),bounds=rangeFor(range,size);
  res.set('Accept-Ranges','bytes');
  if (!bounds) return res.status(416).set('Content-Range','bytes */'+size).end();
  const [start,end]=bounds;
  if(range) res.status(206).set('Content-Range',`bytes ${start}-${end}/${size}`);
  res.set({'Content-Type':meta.mime,'Content-Length':String(end-start+1)});
  if(req.method==='HEAD') return res.end();
  // Limit memory even on open-ended Safari requests. Don't acquire a pool
  // client during backpressure or download more after a seek/disconnect.
  const abort=new AbortController();
  res.once('close',()=>abort.abort());
  try {
    for(let offset=start;offset<=end && !res.destroyed;){
      const part=Math.floor(offset/chunkSize), within=offset%chunkSize;
      const length=Math.min(chunkSize-within,end-offset+1);
      const {rows:[piece]}=await db.query(`SELECT substring(payload FROM $4::int FOR $5::int) AS data
        FROM BarnMediaChunks WHERE gid=$1 AND asset=$2 AND part=$3`,[gid,asset,part,within+1,length]);
      if (!piece || piece.data.length!==length) return res.destroy();
      if (res.destroyed) return;
      if (!res.write(piece.data)) await once(res,'drain',{signal:abort.signal});
      offset+=length;
    }
    if(!res.destroyed) res.end();
  }catch{ res.destroy(); }
});

const progress = async (conn,gid,asset) => {
  const {rows:[row]}=await conn.query(`SELECT m.bytes::float8 AS size,m.file_id AS "fileId",m.complete,
     COALESCE(sum(octet_length(b.payload)),0)::float8 AS received,
     COALESCE(array_agg(b.part ORDER BY b.part) FILTER (WHERE b.part IS NOT NULL),'{}') AS parts
    FROM BarnMedia m LEFT JOIN BarnMediaChunks b USING(gid,asset)
    WHERE m.gid=$1 AND m.asset=$2 GROUP BY m.gid,m.asset`,[gid,asset]);
  return {chunkSize,...(row||{size:0,fileId:'',complete:false,received:0,parts:[]})};
};
async function uploadTarget(req,res,next) {
  if(!valid(req.params))return res.sendStatus(400);
  await prepare();
  const {gid,asset}=req.params;
  const {rows}=await db.query(`SELECT 1 FROM Games event WHERE event.gid=$1 AND ${verified('event.gid','$2::text')}`,[gid,asset]);
  if(!rows.length) return res.sendStatus(404);
  next();
}
const route='/vision/upload/:gid/:asset';
router.get(route,requireAdmin,uploadTarget,async(req,res)=>{
  res.json(await progress(db,req.params.gid,req.params.asset));
});
router.post(route,requireAdmin,uploadTarget,
  express.raw({type:'application/octet-stream',limit:chunkSize,inflate:false}),
  async(req,res)=>{
    const {gid,asset}=req.params, fileId=req.get('x-file-id')||'';
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(req.get('content-range')||'');
    if(!range || !Buffer.isBuffer(req.body) || !/^[a-f0-9]{64}$/.test(fileId))return res.sendStatus(400);
    const [,start,end,total]=range.map(Number);
    if(!total || total>maxSize || start>=total || start%chunkSize ||
       end!==Math.min(start+chunkSize,total)-1 || req.body.length!==end-start+1)return res.sendStatus(400);
    const part=start/chunkSize, checksum=digest(req.body);
    const mime=req.body.toString('ascii',4,8)==='ftyp'?'video/mp4':
      req.body.toString('hex',0,4)==='1a45dfa3'?'video/webm':null;
    if(!part && !mime)return res.sendStatus(415);
    const status=await db.transaction(async conn=>{
      if(!part) {
        await conn.query('SELECT pg_advisory_xact_lock(5266001)');
        const {rows}=await conn.query('SELECT 1 FROM BarnMedia WHERE gid=$1 AND asset=$2',[gid,asset]);
        if(!rows.length) {
          if(!await fits(conn,total)) return {full:true};
          await conn.query(`INSERT INTO BarnMedia(gid,asset,file_id,bytes,mime)
            VALUES($1,$2,$3,$4,$5)`,[gid,asset,fileId,total,mime]);
        }
      }
      const {rows:[meta]}=await conn.query(`SELECT file_id,bytes,complete FROM BarnMedia
        WHERE gid=$1 AND asset=$2 FOR UPDATE`,[gid,asset]);
      if(!meta || meta.file_id!==fileId || Number(meta.bytes)!==total)return null;
      const {rows:[old]}=await conn.query(`SELECT checksum FROM BarnMediaChunks
        WHERE gid=$1 AND asset=$2 AND part=$3`,[gid,asset,part]);
      if(old && old.checksum!==checksum)return null;
      if(!old)await conn.query(`INSERT INTO BarnMediaChunks(gid,asset,part,checksum,payload)
        VALUES($1,$2,$3,$4,$5)`,[gid,asset,part,checksum,req.body]);
      const state=await progress(conn,gid,asset);
      if(!state.complete && state.received===total){
        await conn.query('UPDATE BarnMedia SET complete=true WHERE gid=$1 AND asset=$2',[gid,asset]);
        state.complete=true;
      }
      return state;
    });
    if(status?.full)return res.status(507).json({error:'Not enough scorebook storage for this video.'});
    if(!status)return res.status(409).json({error:'Resume the same file starting with part 0.'});
    res.json(status);
  });
router.use(['/vision/media','/vision/upload'],(err,req,res,next)=>{
  if(res.headersSent)return res.destroy();
  if(err.type==='entity.too.large')return res.sendStatus(413);
  res.status(503).json({error:'Footage is temporarily unavailable.'});
});

module.exports=Object.assign(router,{prepareMedia:prepare,availableMedia,canAccess,isEstablished});
