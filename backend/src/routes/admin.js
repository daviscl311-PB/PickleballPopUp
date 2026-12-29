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

module.exports = router;
