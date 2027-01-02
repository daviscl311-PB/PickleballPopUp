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
      c.list AS clips, m.list AS markers
    FROM recorded JOIN Games g USING (gid)
    LEFT JOIN (SubGames s JOIN rosters r USING (sgid)) ON s.gid=g.gid
    LEFT JOIN BarnScoreOnly b ON b.sgid=s.sgid
    LEFT JOIN clips c ON c.sgid=s.sgid
    LEFT JOIN markers m ON m.sgid=s.sgid
    WHERE NOT EXISTS (
      SELECT 1 FROM GamePlayers gp WHERE gp.gid=g.gid AND gp.uid=$3
      AND gp.status IN ('declined','not_selected')
    )
    ORDER BY g.gametime DESC, g.gid DESC, s.createdat, s.sgid
  `, [firstReplayEvent, venueTz(), uid]);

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
  return [...events.values()];
}

module.exports = { visionArchive };
