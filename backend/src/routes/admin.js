const express = require("express");
const db = require("../db");
const { requireAdmin } = require("../auth");
const notify = require("../notify");
const { AccountError, createAccount, setPin, removeAccount, cleanUsername } = require("../accounts");

const router = express.Router();
router.use(requireAdmin);

const intList = (v) => Array.isArray(v) && v.every(Number.isInteger) ? v : null;
const noteOf = (v) => (typeof v === "string" ? v.slice(0, 300) : "");
const fail = (res, e) => {
  if (e instanceof AccountError) return res.status(e.status).json({ error: e.message });
  console.error(e); res.status(500).json({ error: "Server error" });
};

/* ALL PLAYERS + THEIR STATUS FOR ONE EVENT */
router.get("/games/:id/players", async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT Users.UID AS uid, Users.Username AS username, Users.SmsOptIn AS smsoptin,
              RIGHT(Users.PhoneNumber, 4) AS phonelast4, GamePlayers.Status AS status
       FROM Users LEFT JOIN GamePlayers ON GamePlayers.UID = Users.UID AND GamePlayers.GID = $1
       ORDER BY Users.Username`,
      [req.params.id]
    );
    res.json(rows);
  } catch (e) { fail(res, e); }
});

/* ASK AVAILABILITY: sendAt omitted = text now, otherwise queued until then */
router.post("/games/:id/invite", async (req, res) => {
  try {
    const uids = intList(req.body.uids);
    const sendAt = req.body.sendAt ? new Date(req.body.sendAt) : null;
    if (!uids?.length || (sendAt && isNaN(sendAt))) return res.status(400).json({ error: "Pick players and a valid time" });
    const sent = await notify.queueInvites(req.params.id, uids, sendAt, noteOf(req.body.note));
    res.json({ sentNow: sent, queued: uids.length - sent });
  } catch (e) { fail(res, e); }
});

/* CONFIRM FINAL ROSTER: texts selected + not selected */
router.post("/games/:id/select", async (req, res) => {
  try {
    const uids = intList(req.body.selected);
    if (!uids) return res.status(400).json({ error: "selected must be a list of player ids" });
    res.json(await notify.selectPlayers(req.params.id, uids, noteOf(req.body.note)));
  } catch (e) { fail(res, e); }
});

/* SEND FINAL SCHEDULE (with names) TO SELECTED PLAYERS */
router.post("/games/:id/schedule", async (req, res) => {
  try {
    res.json({ sent: await notify.sendSchedule(req.params.id, noteOf(req.body.note)) });
  } catch (e) { fail(res, e); }
});

/* PLAYER MANAGEMENT: add and remove players without the sign-up flow (no group code; the admin is the invitation) */
const textState = `SmsOptIn AS smsoptin, xmin::text AS version, SmsPausedBy IS NOT NULL AS paused,
  NOT SmsOptIn AND SmsOptedOutAt IS NOT NULL AND SmsPausedBy IS NULL AS optedout,
  COALESCE(DailyRecapPhone=PhoneNumber::text,false) AS recaps`;

router.get("/players", async (_req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT Users.UID AS uid, Users.Username AS username, Users.PhoneNumber AS phone, ${textState},
              Users.IsAdmin AS isadmin, Users.CreatedAt AS createdat,
              (SELECT COUNT(DISTINCT SubGamePlayers.SGID)::int FROM SubGamePlayers JOIN SubGames ON SubGames.SGID = SubGamePlayers.SGID
               WHERE SubGamePlayers.UID = Users.UID AND SubGames.Status = 'completed') AS games
       FROM Users ORDER BY LOWER(Users.Username)`
    );
    res.set("Cache-Control", "private, no-store").json(rows);
  } catch (e) { fail(res, e); }
});

// A stale roster must never override a newer STOP, phone change or player preference.
router.put("/players/:uid/texts", async (req, res) => {
  try {
    const uid = Number(req.params.uid);
    const { enabled, confirmed, version } = req.body || {};
    if (!Number.isInteger(uid) || uid < 1 || uid > 2147483647 || typeof enabled !== "boolean" ||
        typeof version !== "string" || !/^[0-9]+$/.test(version))
      return res.status(400).json({ error: "Choose a player and a text setting." });
    if (enabled && confirmed !== true)
      return res.status(400).json({ error: "Confirm the player's permission first." });
    const { rows } = await db.query(
      `UPDATE Users SET SmsOptIn=$2,
         SmsPausedBy=CASE WHEN $2 THEN NULL ELSE $3::integer END,
         SmsOptedInAt=CASE WHEN $2 THEN NOW() ELSE SmsOptedInAt END,
         SmsOptedOutAt=CASE WHEN $2 THEN SmsOptedOutAt ELSE NOW() END
       WHERE UID=$1 AND xmin::text=$4 AND SmsOptIn <> $2
         AND (NOT $2 OR (PhoneNumber ~ '^[0-9]{10,15}$' AND (SmsOptedOutAt IS NULL OR SmsPausedBy IS NOT NULL)))
       RETURNING ${textState}`, [uid, enabled, req.user.uid, version]
    );
    if (!rows.length) return res.status(409).json({ error: "Check the updated player details and text permissions." });
    res.json(rows[0]);
  } catch (e) { fail(res, e); }
});

// Only an explicit confirmation of player consent enables scheduling texts.
router.post("/players", async (req, res) => {
  try {
    res.status(201).json(await createAccount({ username: req.body.username, pin: req.body.pin, phoneNumber: req.body.phoneNumber, smsOptIn: req.body.smsOptIn === true,
      recapConfirmedBy: req.body.recapOptIn === true ? req.user.uid : null }));
  } catch (e) { fail(res, e); }
});

// Change a player's username, e.g. to fix capital letters. Their sign-in, history and hosted events follow the new name.
router.put("/players/:uid", async (req, res) => {
  try {
    const uid = Number(req.params.uid);
    const name = cleanUsername(req.body.username);
    if (!Number.isInteger(uid)) return res.status(400).json({ error: "Bad player id" });
    if (!name) return res.status(400).json({ error: "Username must be 1 to 30 characters" });
    const { rows } = await db.query("SELECT Username AS username FROM Users WHERE UID = $1", [uid]);
    if (!rows[0]) return res.status(404).json({ error: "No such player" });
    if ((await db.query("SELECT 1 FROM Users WHERE LOWER(Username) = LOWER($1) AND UID <> $2", [name, uid])).rows.length) return res.status(409).json({ error: "Username already exists" });
    await db.query("UPDATE Users SET Username = $1 WHERE UID = $2", [name, uid]);
    await db.query("UPDATE Games SET CreatedBy = $1 WHERE LOWER(CreatedBy) = LOWER($2)", [name, rows[0].username]);
    res.json({ username: name });
  } catch (e) { fail(res, e); }
});

// New PIN for a player who forgot theirs. Ends their sign-ins (not the admin's own, when it is their own PIN).
router.post("/players/:uid/pin", async (req, res) => {
  try {
    const uid = Number(req.params.uid);
    if (!Number.isInteger(uid)) return res.status(400).json({ error: "Bad player id" });
    const { rows } = await db.query("SELECT Username AS username FROM Users WHERE UID = $1", [uid]);
    if (!rows[0]) return res.status(404).json({ error: "No such player" });
    const keep = uid === req.user.uid ? req.get("authorization").replace(/^Bearer /, "") : null;
    await setPin(uid, req.body.pin);
    if (keep) await db.query("INSERT INTO Sessions (Token, UID) VALUES ($1, $2) ON CONFLICT DO NOTHING", [keep, uid]);
    res.json({ username: rows[0].username });
  } catch (e) { fail(res, e); }
});

// Make a player an admin, or take it away. Not for yourself, so the last admin can never lock everyone out.
router.post("/players/:uid/admin", async (req, res) => {
  try {
    const uid = Number(req.params.uid);
    if (!Number.isInteger(uid) || typeof req.body.isAdmin !== "boolean") return res.status(400).json({ error: "Bad request" });
    if (uid === req.user.uid) return res.status(400).json({ error: "You can't change your own admin access." });
    const { rows } = await db.query("UPDATE Users SET IsAdmin = $2 WHERE UID = $1 RETURNING Username AS username", [uid, req.body.isAdmin]);
    if (!rows[0]) return res.status(404).json({ error: "No such player" });
    res.json({ username: rows[0].username, isAdmin: req.body.isAdmin });
  } catch (e) { fail(res, e); }
});

router.delete("/players/:uid", async (req, res) => {
  try {
    const uid = Number(req.params.uid);
    if (!Number.isInteger(uid)) return res.status(400).json({ error: "Bad player id" });
    if (uid === req.user.uid) return res.status(400).json({ error: "You can't remove your own account here. Use Settings." });
    const { rows } = await db.query("SELECT Username AS username FROM Users WHERE UID = $1", [uid]);
    if (!rows[0]) return res.status(404).json({ error: "No such player" });
    await removeAccount(uid);
    res.json({ removed: rows[0].username });
  } catch (e) { fail(res, e); }
});

/* TEXT LOG */
router.get("/outbox", async (req, res) => {
  try {
    const { rows } = await db.query(
      "SELECT ID AS id, Username AS username, Kind AS kind, Direction AS direction, Body AS body, Status AS status, Error AS error, CreatedAt AS createdat FROM SmsLog ORDER BY ID DESC LIMIT 40"
    );
    res.json(rows);
  } catch (e) { fail(res, e); }
});

/* TEST AIDS: fake a player's text reply, and run due invites/reminders now */
router.post("/simulate-reply", async (req, res) => {
  try {
    const { rows } = await db.query("SELECT PhoneNumber AS phone FROM Users WHERE UID = $1", [req.body.uid]);
    if (!rows[0]?.phone) return res.status(400).json({ error: "Player has no phone number" });
    await notify.handleReply(rows[0].phone, String(req.body.text || ""));
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

router.post("/run-scheduler", async (_req, res) => {
  try {
    res.json({ invites: await notify.sendDueInvites(), reminders: await notify.sendDueReminders() });
  } catch (e) { fail(res, e); }
});

// Test games belong to one admin. They never enter live game, player, marker or notification tables.
const emptyCourt = (rev = 0) => ({ epoch:rev, rev, roster:[], games:[], count:0, marks:[] });
const viewCourt = ({ marks, ...court }) => court;
let ready;
router.use("/practice", async (req, res, next) => {
  try {
    ready ??= db.query("CREATE TABLE IF NOT EXISTS PracticeCourts (uid INTEGER PRIMARY KEY REFERENCES Users(uid) ON DELETE CASCADE, state JSONB NOT NULL)");
    await ready;
    res.set("Cache-Control", "no-store");
    next();
  } catch (e) { ready = null; fail(res, e); }
});

router.get(["/practice", "/practice/markers"], async (req, res) => {
  try {
    const { rows } = await db.query("SELECT state FROM PracticeCourts WHERE uid=$1", [req.user.uid]);
    const court = rows[0]?.state || emptyCourt();
    res.json(req.path.endsWith("/markers") ? { rows:court.marks.filter(m => !m.removed), now:Date.now() } : viewCourt(court));
  } catch (e) { fail(res, e); }
});

function changeCourt(c, b) {
  const check = (ok, message) => { if (!ok) throw new AccountError(400, message); };
  const active = c.games.find(g => g.status === "in_progress");
  const now = new Date().toISOString();
  // Every reset retires the previous remote queue. Delayed taps can still sync across games within a test.
  const tap = b.action === "mark";
  if (b.epoch !== c.epoch || (!tap && b.rev !== c.rev)) throw new AccountError(409, "Test games changed. Refresh and try again.");
  if (b.action === "reset") return emptyCourt(c.rev + 1);
  if (tap) {
    const m = b.mark;
    const g = c.games.find(x => x.sgid === m?.sgid);
    check(g && typeof m.marker === "string" && /^[a-f0-9-]{36}$/i.test(m.marker) &&
      ["Body Bag","Net Cord","Outburst","Great Rally","Winner","Replay"].includes(m.kind) &&
      (m.player == null || [...g.team1,...g.team2].includes(m.player)) &&
      (m.video == null || (Number.isInteger(m.video) && m.video >= 0 && m.video <= 86400000)), "Invalid marker");
    check(Number.isInteger(m.tapped) && m.tapped >= Date.parse(g.startedat)-5000 &&
      m.tapped <= (g.endedat ? Date.parse(g.endedat) : Date.now())+5000, "Check game time");
    const old = c.marks.find(x => x.marker === m.marker);
    if (old) { if (m.removed) old.removed = true; }
    else {
      check(c.marks.length < 500, "Reset test games before adding more taps.");
      const { marker, sgid, kind, player, tapped, video } = m;
      c.marks.push({ marker, sgid, kind, player, tapped, video:video ?? null, removed:!!m.removed, mine:true });
    }
  } else if (b.action === "opening") {
    check(active && active.sgid === b.sgid, "No matching test game");
    const opening = require("./games").nextOpening(b.opening,active);
    check(opening, "Check the starting positions and try again.");
    active.opening = opening;
    c.rev++;
  } else if (b.action === "scream") {
    check(active && active.sgid === b.sgid, "No matching test game");
    c.count++;
  } else if (b.action === "start") {
    check(!active && c.games.length < 50, active ? "A test game is already running." : "Reset the test session after 50 games.");
    if (!c.roster.length) {
      const r = b.roster;
      check(Array.isArray(r) && r.length >= 2 && r.length <= 12 && r.every(n => cleanUsername(n) && cleanUsername(n) === n) &&
        new Set(r.map(n => n.toLowerCase())).size === r.length, "Use 2 to 12 different player names.");
      c.roster = r;
    }
    const { team1, team2, durationMinutes } = b;
    check(Array.isArray(team1) && Array.isArray(team2) && [1,2].includes(team1.length) && team1.length === team2.length &&
      new Set([...team1,...team2]).size === team1.length*2 && [...team1,...team2].every(n => c.roster.includes(n)), "Choose two valid teams.");
    check(Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 180, "Choose 1 to 180 minutes.");
    c.games.push({ sgid:-(++c.rev), team1, team2, team1score:null, team2score:null, status:"in_progress",
      createdat:now, startedat:now, durationminutes:durationMinutes });
    c.count = 0;
  } else if (b.action === "end") {
    check(active && active.sgid === b.sgid, "No matching test game");
    const { team1score, team2score } = b;
    check((team1score == null && team2score == null) || [team1score,team2score].every(n => Number.isInteger(n) && n >= 0 && n <= 99), "Enter both scores or leave both blank.");
    Object.assign(active, { team1score:team1score ?? null, team2score:team2score ?? null, status:"uncounted", endedat:now });
    c.rev++;
  } else throw new AccountError(400, "Unknown test action");
  return c;
}

router.post("/practice", async (req, res) => {
  try {
    const uid = req.user.uid;
    const result = await db.transaction(async tx => {
      await tx.query("INSERT INTO PracticeCourts(uid,state) VALUES ($1,$2) ON CONFLICT DO NOTHING", [uid,JSON.stringify(emptyCourt())]);
      const { rows } = await tx.query("SELECT state FROM PracticeCourts WHERE uid=$1 FOR UPDATE", [uid]);
      const updated = changeCourt(rows[0].state, req.body || {});
      await tx.query("UPDATE PracticeCourts SET state=$2 WHERE uid=$1", [uid,JSON.stringify(updated)]);
      return viewCourt(updated);
    });
    res.json(result);
  } catch (e) { fail(res, e); }
});

module.exports = router;
