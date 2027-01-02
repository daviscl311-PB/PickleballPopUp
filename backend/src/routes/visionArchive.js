const { venueTz } = require('../tz');

// The edited replay can outlast the original camera recordings.
const firstReplayEvent = 22;
let marks;
function prepareMarks(db) {
  return marks ||= db.query(`CREATE TABLE IF NOT EXISTS BarnRallyMarks (
    uid integer NOT NULL REFERENCES Users(uid) ON DELETE CASCADE,
    sgid integer NOT NULL REFERENCES SubGames(sgid) ON DELETE CASCADE,
    rally integer NOT NULL CHECK (rally BETWEEN 1 AND 2000),
    labels jsonb, saved boolean NOT NULL DEFAULT false,
    PRIMARY KEY(uid,sgid,rally))`).catch(err=>{marks=null;throw err;});
}

async function visionArchive(db, user) {
  // A single snapshot across all days. Aggregate independently to avoid
  // multiplying every tag by the number of camera angles and players.
  // Practice sessions live in PracticeCourts, outside these tables.
  const { rows } = await db.query(`
    WITH clips AS (
      SELECT c.sgid, json_agg(json_build_object(
        'clip', c.clip, 'camera_name', camera_name, 'status', c.status, 'available', media.complete IS TRUE,
        'video_start', video_start, 'duration_ms', duration_ms, 'interrupted', interrupted
      ) ORDER BY video_start, clip) AS list
      FROM BarnVisionClips c JOIN SubGames src ON src.sgid=c.sgid
      LEFT JOIN BarnMedia media ON media.gid=src.gid AND media.asset=c.clip
      WHERE c.status='verified' AND (media.complete IS TRUE OR $3::boolean)
      GROUP BY c.sgid
    ), markers AS (
      SELECT sgid, json_agg(json_build_object(
        'marker', marker, 'kind', kind, 'player', player, 'tapped', tapped, 'video', video
      ) ORDER BY tapped, marker) AS list
      FROM CourtMarkers WHERE NOT removed GROUP BY sgid
    ), rosters AS (
      SELECT p.sgid,
        array_agg(u.username ORDER BY p.seat NULLS LAST, u.username) FILTER (WHERE p.team=1) AS team1,
        array_agg(u.username ORDER BY p.seat NULLS LAST, u.username) FILTER (WHERE p.team=2) AS team2
      FROM SubGamePlayers p JOIN Users u ON p.uid=u.uid GROUP BY p.sgid
    ), recorded AS (
      SELECT s.gid FROM SubGames s JOIN clips USING (sgid)
      UNION SELECT s.gid FROM SubGames s JOIN markers USING (sgid)
      UNION SELECT gid FROM BarnMedia WHERE asset='replay' AND complete
      UNION SELECT $1::int
    )
    SELECT g.gid, to_char(g.gametime AT TIME ZONE 'UTC' AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
      g.status AS event_status, g.location,
      s.sgid, s.status, s.team1score, s.team2score, s.startedat, s.endedat,
      s.opening->>'confirmedAt' AS confirmed, r.team1, r.team2,
      (b.sgid IS NOT NULL AND c.sgid IS NULL) AS "scoreOnly",
      c.list AS clips, m.list AS markers
    FROM recorded JOIN Games g USING (gid)
    LEFT JOIN (SubGames s JOIN rosters r USING (sgid)) ON s.gid=g.gid
    LEFT JOIN BarnScoreOnly b ON b.sgid=s.sgid
    LEFT JOIN clips c ON c.sgid=s.sgid
    LEFT JOIN markers m ON m.sgid=s.sgid
    ORDER BY g.gametime DESC, g.gid DESC, s.createdat, s.sgid
  `, [firstReplayEvent, venueTz(), !!user.isadmin]);

  const events = new Map();
  for (const {gid, day, event_status, location, confirmed, ...row} of rows) {
    if (!events.has(gid)) {
      events.set(gid, {id: gid, day, status: event_status, place: location ?? '', games: []});
    }
    if (row.sgid == null) continue;
    // Preserve the subgames endpoint's order, including uncounted and
    // score-only games. A second camera never changes a game's number.
    const {games} = events.get(gid);
    games.push({
      ...row, number: games.length + 1, team1: row.team1 ?? [], team2: row.team2 ?? [],
      opening: confirmed ? {confirmedAt: confirmed} : null,
      clips: row.clips ?? [], markers: row.markers ?? []
    });
  }
  const {rows:marks}=await db.query(`SELECT sg.gid AS event,m.sgid,m.rally,m.labels,m.saved
    FROM BarnRallyMarks m JOIN SubGames sg ON m.sgid=sg.sgid
    WHERE m.uid=$1 AND (m.saved OR m.labels IS NOT NULL)
    ORDER BY sg.gid,m.sgid,m.rally`,[user.uid]);
  return {events:[...events.values()], marks};
}

const kinds = new Set(['Body Bag','Net Cord','Outburst','Great Rally','Winner','Replay','ATP','Great Get']);
const id = n => Number.isInteger(n) && n>0 && n<=2147483647;

async function saveMark(db, uid, {event, sgid, rally, saved, labels}) {
  if (!id(event)||!id(sgid)||!id(rally)||rally>2000 ||
      (saved===undefined && labels===undefined) ||
      (saved!==undefined && typeof saved!=='boolean') ||
      (labels!==undefined && (!Array.isArray(labels)||labels.length>40)))return null;
  const {rows}=await db.query(`SELECT u.username FROM SubGames sg
    JOIN SubGamePlayers sp ON sp.sgid=sg.sgid JOIN Users u ON u.uid=sp.uid
    WHERE sg.gid=$1 AND sg.sgid=$2 AND sg.status IN ('completed','uncounted')`,[event,sgid]);
  if (!rows.length)return null;
  const clean=[];
  for (const label of labels||[]) {
    const kind=label?.kind??label?.tag;
    if (!kinds.has(kind) || (label.player!==undefined && typeof label.player!=='string'))return null;
    const player=(label.player||'').trim();
    if (player && !rows.some(r=>r.username.toLowerCase()===player.toLowerCase()))return null;
    if(!clean.some(l=>l.kind===kind&&l.player.toLowerCase()===player.toLowerCase()))clean.push({kind,player});
  }
  // Absent fields preserve previous choices even when updates overlap.
  // An empty label array explicitly hides the original review labels.
  const result=await db.query(`INSERT INTO BarnRallyMarks(uid,sgid,rally,labels,saved)
    VALUES ($1,$2,$3,$4::jsonb,COALESCE($5::boolean,false))
    ON CONFLICT(uid,sgid,rally) DO UPDATE SET
      labels=COALESCE(EXCLUDED.labels,BarnRallyMarks.labels),
      saved=COALESCE($5::boolean,BarnRallyMarks.saved)
    RETURNING sgid,rally,labels,saved`,
    [uid,sgid,rally,labels===undefined?null:JSON.stringify(clean),saved??null]);
  return {event,...result.rows[0]};
}

module.exports={prepareMarks,visionArchive,saveMark};
