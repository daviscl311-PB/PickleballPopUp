const { venueTz } = require('../tz');

// The December 31 edited replay lives in the private player independently
// of the court cameras. Include its scorebook even if no raw clips remain.
const firstReplayEvent = 22;

async function visionArchive(db, uid) {
  // A single snapshot across all days. Aggregate independently to avoid
  // multiplying every tag by the number of camera angles and players.
  // Practice sessions live in PracticeCourts, outside these tables.
  const { rows } = await db.query(`
    WITH clips AS (
      SELECT sgid, json_agg(json_build_object(
        'clip', clip, 'camera_name', camera_name, 'status', status,
        'video_start', video_start, 'duration_ms', duration_ms, 'interrupted', interrupted
      ) ORDER BY video_start, clip) AS list
      FROM BarnVisionClips GROUP BY sgid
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
      UNION SELECT $1::int
    )
    SELECT g.gid, to_char(g.gametime AT TIME ZONE 'UTC' AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
      g.status AS event_status, g.location,
      s.sgid, s.status, s.team1score, s.team2score, s.startedat, s.endedat,
      s.opening->>'confirmedAt' AS confirmed, r.team1, r.team2,
      (b.sgid IS NOT NULL AND c.sgid IS NULL) AS "scoreOnly",
      c.list AS clips, m.list AS markers,
      CASE WHEN row_number() OVER (PARTITION BY g.gid ORDER BY s.createdat,s.sgid)=1
        THEN idx.points END AS cached
    FROM recorded JOIN Games g USING (gid)
    LEFT JOIN (SubGames s JOIN rosters r USING (sgid)) ON s.gid=g.gid
    LEFT JOIN BarnScoreOnly b ON b.sgid=s.sgid
    LEFT JOIN clips c ON c.sgid=s.sgid
    LEFT JOIN markers m ON m.sgid=s.sgid
    LEFT JOIN BarnReplayIndex idx ON idx.gid=g.gid AND idx.uid=$3
      AND idx.day=(g.gametime AT TIME ZONE 'UTC' AT TIME ZONE $2)::date
    WHERE NOT EXISTS (
      SELECT 1 FROM GamePlayers gp WHERE gp.gid=g.gid AND gp.uid=$3
      AND gp.status IN ('declined','not_selected')
    )
    ORDER BY g.gametime DESC, g.gid DESC, s.createdat, s.sgid
  `, [firstReplayEvent, venueTz(), uid]);

  const events = new Map();
  const saved = new Map();
  for (const {gid, day, event_status, location, confirmed, cached, ...row} of rows) {
    if (cached) saved.set(gid, cached);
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
  const catalogs = [];
  for (const [event, raw] of saved) {
    // An archived scorebook may have been corrected since the last visit.
    const session = events.get(event);
    const points = cleanPoints(session, raw);
    if (points) catalogs.push({event, day: session.day, games: [],
      points: points.map(p => ({...p, note: '', saved: false}))});
  }
  return {events:[...events.values()], catalogs};
}

const kinds = new Set(['Body Bag','Net Cord','Outburst','Great Rally','Winner','Replay','ATP','Great Get']);
const offset = n => Number.isInteger(n) && Math.abs(n) <= 86_400_000;

function cleanPoints(session, points) {
  if (!Array.isArray(points) || !points.length || points.length>1000) return null;
  const result = [];
  for (const p of points) {
    if (!p || !Number.isInteger(p.game) || p.index !== result.length) return null;
    const g = session.games[p.game-1], prev = result[result.length-1];
    if (!g || g.sgid !== p.sgid || g.scoreOnly || (prev && p.game < prev.game) ||
        p.rally !== (prev?.game===p.game ? prev.rally+1 : 1) ||
        (prev?.game===p.game && p.startMs<=prev.startMs) ||
        !offset(p.startMs) || !offset(p.endMs) || p.endMs<=p.startMs ||
        !Number.isFinite(p.seconds) || p.seconds<=0 || p.seconds>3600 ||
        !(p.shots===null || Number.isInteger(p.shots) && p.shots>=0 && p.shots<=5000) ||
        !Array.isArray(p.labels) || p.labels.length>40) return null;
    const labels = [];
    for (const l of p.labels) {
      if (!kinds.has(l?.kind) || typeof l.player!=='string') return null;
      const player = l.player.trim();
      if (player && ![...g.team1,...g.team2].some(n => n.toLowerCase()===player.toLowerCase())) return null;
      labels.push({kind:l.kind, player});
    }
    const {index,sgid,game,rally,shots,seconds,startMs,endMs} = p;
    result.push({index,sgid,game,rally,shots,seconds,startMs,endMs,labels});
  }
  return result;
}

async function saveCatalog(db, uid, catalog) {
  if (catalog?.event!==firstReplayEvent || typeof catalog.day!=='string') return false;
  const {events} = await visionArchive(db, uid);
  const session = events.find(e => e.id===catalog.event && e.day===catalog.day);
  const points = session && cleanPoints(session,catalog.points);
  if (!points) return false;
  await db.query(`INSERT INTO BarnReplayIndex(uid,gid,day,points) VALUES ($1,$2,$3,$4::jsonb)
    ON CONFLICT(uid,gid) DO UPDATE SET day=excluded.day, points=excluded.points
    WHERE BarnReplayIndex.day<>excluded.day OR BarnReplayIndex.points<>excluded.points`,
    [uid,session.id,session.day,JSON.stringify(points)]);
  return true;
}

module.exports = { visionArchive, saveCatalog };
