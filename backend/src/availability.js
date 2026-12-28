const db = require("./db");
const { sendSmsToUser, log } = require("./sms");
const { parseDays, dayList } = require("./days");
const { getSettings, fill } = require("./settings");
const { parts, addDays, weekStartFor, zonedToUtc, venueTz } = require("./tz");

const DAYS = [1, 2, 3, 4, 5];
const toList = (s) => (s ? s.split(",").map(Number) : []);
const toStr = (days) => [...new Set(days)].sort().join(",");
const link = () => `${process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3001}`}/schedule`;
const range = (weekStart) => {
  const f = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${f(weekStart)} - ${f(addDays(weekStart, 4))}`;
};
// Venue-time label for a moment, like "Sun 5:00 PM".
const stamp = (date) => date.toLocaleString("en-US", { timeZone: venueTz(), weekday: "short", hour: "numeric", minute: "2-digit" });
const weekdayOf = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay(); // 0 = Sunday
// The Monday after a day: the week a blast on that day asks about (Sunday -> tomorrow, Saturday -> in two days).
const nextMonday = (ymd) => addDays(ymd, ((8 - weekdayOf(ymd)) % 7) || 7);
// First cutoff_day at cutoff_time after the blast. A manual blast sent long after that moment (more than 4 days to the next one)
// gets a 6-hour window instead of a cutoff a week away.
function cutoffAfter(sentAt, s) {
  const start = parts(sentAt).ymd;
  for (let i = 0; i <= 7; i++) {
    const ymd = addDays(start, i);
    if (weekdayOf(ymd) !== Number(s.cutoff_day)) continue;
    const at = zonedToUtc(ymd, s.cutoff_time);
    if (at > sentAt) return at.getTime() - sentAt.getTime() > 4 * 24 * 3600e3 ? new Date(sentAt.getTime() + 6 * 3600e3) : at;
  }
  return new Date(sentAt.getTime() + 6 * 3600e3);
}
const textable = `SELECT UID AS uid, Username AS username, PhoneNumber AS phonenumber, SmsOptIn AS smsoptin FROM Users WHERE SmsOptIn = TRUE AND PhoneNumber IS NOT NULL`;

/* ---------- Sunday blast ---------- */

// Texts every opted-in player the weekly question. One poll per week: the row is claimed first, so a restart
// or a second tick can never send it twice.
async function sendBlast(weekStart, now = new Date()) {
  const s = await getSettings();
  const sentAt = now;
  const { rows } = await db.query(
    "INSERT INTO WeeklyPolls (WeekStart, SentAt, CutoffAt) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING WeekStart",
    [weekStart, sentAt, cutoffAfter(sentAt, s)]
  );
  if (!rows.length) return { alreadySent: true, sent: 0 };
  const { rows: users } = await db.query(textable);
  const text = fill(s.blast_text, { range: range(weekStart) });
  for (const u of users) await sendSmsToUser(u, text, { kind: "week_blast" });
  return { alreadySent: false, sent: users.length };
}

// Texts the players who have not answered the weekly question yet (no reply of any kind, "None" and unreadable ones count as answers).
// Once per poll: the row is claimed first. force (the admin's button) may send again after 2 minutes.
const reminderBody = (s, weekStart, cutoff) => fill(s.nudge_text, { range: range(weekStart), cutoff: stamp(new Date(cutoff)) });
async function nudge(weekStart, now = new Date(), { force = false, preview } = {}) {
  const s = await getSettings();
  if(force){
    const {rows:[poll]}=await db.query("SELECT CutoffAt FROM WeeklyPolls WHERE WeekStart=$1",[weekStart]);
    if(!poll || new Date(poll.cutoffat)<=now) return {closed:true,sent:0};
    if(!preview?.ids?.length || preview.text!==reminderBody(s,weekStart,poll.cutoffat)) return {changed:true,sent:0};
  }
  const claimed = await db.query(
    `UPDATE WeeklyPolls SET NudgeSentAt = $2::timestamp
     WHERE WeekStart = $1 AND CutoffAt > $2::timestamp AND (NudgeSentAt IS NULL OR ($3::boolean AND NudgeSentAt < $2::timestamp - INTERVAL '2 minutes'))
     RETURNING CutoffAt AS cutoffat`,
    [weekStart, now, force]
  );
  if (!claimed.rows.length) return { alreadySent: true, sent: 0 };
  const { rows: users } = await db.query(`${textable} AND UID NOT IN (SELECT UID FROM Availability WHERE WeekStart = $1)`, [weekStart]);
  const text = reminderBody(s,weekStart,claimed.rows[0].cutoffat);
  const result={alreadySent:false,sent:0,failed:0,dry_run:0,skipped:0};
  for(const u of users){
    if(force && !preview.ids.includes(u.uid))continue;
    const {rows:[current]}=await db.query(`${textable} AND UID=$1 AND NOT EXISTS
      (SELECT 1 FROM Availability WHERE WeekStart=$2 AND UID=$1)`,[u.uid,weekStart]);
    if(!current){result.skipped++;continue;}
    const status=await sendSmsToUser(current,text,{kind:'week_nudge'});
    result[status]=(result[status]||0)+1;
  }
  return result;
}

// Runs every minute: the blast on blast_day after blast_time, and the reminder to non-responders shortly before the cutoff.
// Each only when the admin switched it on. `now` is a parameter so the checks can pretend it is another day.
async function tick(now = new Date()) {
  const s = await getSettings();
  const p = parts(now);
  const [h, m] = s.blast_time.split(":").map(Number);
  if (s.blast_auto === "1" && p.dow === Number(s.blast_day) && p.h * 60 + p.min >= h * 60 + m) await sendBlast(nextMonday(p.ymd), now);
  if (s.nudge_auto === "1") {
    // Due from nudge_hours before the cutoff, but never within 2 hours of the blast (a late manual blast should not be nagged at once).
    const { rows } = await db.query(
      `SELECT WeekStart AS weekstart FROM WeeklyPolls
       WHERE NudgeSentAt IS NULL AND CutoffAt > $1::timestamp
         AND GREATEST(CutoffAt - ($2::numeric * INTERVAL '1 hour'), SentAt + INTERVAL '2 hours') <= $1::timestamp`,
      [now, Number(s.nudge_hours) || 0]
    );
    for (const r of rows) await nudge(r.weekstart, now);
  }
}

// The next automatic weekly question: the next blast_day at blast_time, skipping a week whose question was already sent.
async function nextBlast(s, now = new Date()) {
  const start = parts(now).ymd;
  for (let i = 0; i <= 21; i++) {
    const ymd = addDays(start, i);
    if (weekdayOf(ymd) !== Number(s.blast_day)) continue;
    const at = zonedToUtc(ymd, s.blast_time);
    if (at <= now) continue;
    const weekStart = nextMonday(ymd);
    if ((await db.query("SELECT 1 FROM WeeklyPolls WHERE WeekStart = $1", [weekStart])).rows.length) continue;
    return { at, weekStart };
  }
  return null;
}

/* ---------- replies ---------- */

// The poll that a reply right now belongs to: the latest one whose week has not ended.
async function openPoll() {
  const { rows } = await db.query(
    "SELECT WeekStart AS weekstart, CutoffAt AS cutoffat FROM WeeklyPolls WHERE WeekStart >= $1 AND WeekStart <= $2 ORDER BY WeekStart DESC LIMIT 1",
    [addDays(parts().ymd, -5), addDays(parts().ymd, 7)]
  );
  return rows[0] || null;
}

async function saveAvailability(weekStart, uid, kind, days, raw, late = false) {
  await db.query(
    `INSERT INTO Availability (WeekStart, UID, Days, Status, Raw, Late, UpdatedAt) VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (WeekStart, UID) DO UPDATE SET Days = $3, Status = $4, Raw = $5, Late = $6, UpdatedAt = NOW()`,
    [weekStart, uid, toStr(days), kind, raw, late]
  );
}

// Returns true when the reply was an answer to the weekly question (so the caller stops there).
async function handleReply(user, text) {
  const poll = await openPoll();
  if (!poll) return false;
  const s = await getSettings();
  const r = parseDays(text);
  const late = new Date() > new Date(poll.cutoffat);
  await saveAvailability(poll.weekstart, user.uid, r.kind, r.days, text, late && r.kind !== "unclear");
  if (r.kind === "unclear") {
    if (s.ack_replies === "1") await sendSmsToUser(user, s.unclear_text, { kind: "week_reply" });
  } else if (!late && s.ack_replies === "1") {
    await sendSmsToUser(user, r.kind === "none" ? s.ack_none_text : fill(s.ack_days_text, { days: dayList(r.days) }), { kind: "week_reply" });
  } // late replies get no text; the admin still sees them
  return true;
}

/* ---------- admin dashboard ---------- */

async function getWeek(weekStart) {
  const { rows: pollRows } = await db.query("SELECT SentAt AS sentat, CutoffAt AS cutoffat, NudgeSentAt AS nudgesentat FROM WeeklyPolls WHERE WeekStart = $1", [weekStart]);
  const { rows: sumRows } = await db.query("SELECT SentAt AS sentat FROM WeeklySummaries WHERE WeekStart = $1", [weekStart]);
  const { rows: av } = await db.query(
    `SELECT Availability.UID AS uid, Users.Username AS username, Days AS days, Status AS status, Raw AS raw, Late AS late
     FROM Availability JOIN Users ON Users.UID = Availability.UID WHERE WeekStart = $1 ORDER BY Users.Username`,
    [weekStart]
  );
  const { rows: games } = await db.query(
    "SELECT GID AS gid, PollDay AS day, GameTime AS gametime, Location AS location FROM Games WHERE PollWeek = $1", [weekStart]
  );
  const { rows: sel } = await db.query(
    `SELECT Games.PollDay AS day, GamePlayers.UID AS uid, Users.Username AS username FROM GamePlayers
     JOIN Games ON Games.GID = GamePlayers.GID JOIN Users ON Users.UID = GamePlayers.UID
     WHERE Games.PollWeek = $1 AND GamePlayers.Status = 'selected'`, [weekStart]
  );
  const chosen = new Set(sel.map((x) => `${x.day}:${x.uid}`));
  const { rows: everyone } = await db.query(
    `SELECT UID AS uid, Username AS username, SmsOptIn AS smsoptin, RIGHT(PhoneNumber, 4) AS phonelast4 FROM Users WHERE SmsOptIn = TRUE AND PhoneNumber IS NOT NULL ORDER BY Username`
  );
  const answered = new Set(av.map((a) => a.uid));
  const days = Object.fromEntries(DAYS.map((d) => [d, []]));
  for (const a of av) if (a.status !== "unclear") for (const d of toList(a.days)) days[d]?.push({ uid: a.uid, username: a.username, confirmed: chosen.has(`${d}:${a.uid}`), late: a.late });
  // Safety net: a picked player always shows under their day, whatever they replied, so a later Confirm cannot drop them.
  for (const x of sel) if (!days[x.day]?.some((p) => p.uid === x.uid)) days[x.day]?.push({ uid: x.uid, username: x.username, confirmed: true, late: false });
  const { rows: roster } = await db.query("SELECT UID AS uid, Username AS username, SmsOptIn AS smsoptin FROM Users ORDER BY LOWER(Username)");
  const s = await getSettings();
  return {
    reminderText: pollRows[0] ? reminderBody(s,weekStart,pollRows[0].cutoffat) : "",
    roster, weekStart, range: range(weekStart), poll: pollRows[0] || null, summary: sumRows[0] || null, settings: s, nextBlast: await nextBlast(s), days,
    games: Object.fromEntries(DAYS.map((d) => { const g = games.find((x) => x.day === d); return [d, g ? { gid: g.gid, time: g.gametime, location: g.location } : null]; })),
    none: av.filter((a) => a.status === "none").map((a) => ({ uid: a.uid, username: a.username, late: a.late })),
    unclear: av.filter((a) => a.status === "unclear").map((a) => ({ uid: a.uid, username: a.username, raw: a.raw })),
    noReply: everyone.filter((u) => !answered.has(u.uid)),
  };
}

// Admin fixes an unclear reply (or answers for a player who called in).
async function setDays(weekStart, uid, days) {
  const clean = days.filter((d) => DAYS.includes(d));
  await saveAvailability(weekStart, uid, clean.length ? "manual" : "none", clean, "(set by admin)");
}

/* ---------- confirming a day ---------- */

// days = { "1": { uids: [...], time: "18:00", location: "court 1" }, ... }. Each day with at least one player becomes
// an event. Players who said they could play but were not picked are hidden from it. Afterwards every player whose
// set of confirmed days changed gets one text; players nobody picked get none.
async function confirmWeek(weekStart, input, adminName) {
  const s = await getSettings();
  for (const d of DAYS) {
    const cfg = input[d];
    if (!cfg) continue; // day not part of this save
    const asked = (cfg.uids || []).filter(Number.isInteger);
    const uids = asked.length ? (await db.query("SELECT UID AS uid FROM Users WHERE UID = ANY($1::int[])", [asked])).rows.map((r) => r.uid) : [];
    const { rows: ex } = await db.query("SELECT GID AS gid FROM Games WHERE PollWeek = $1 AND PollDay = $2", [weekStart, d]);
    let gid = ex[0]?.gid;
    if (!uids.length) { // nobody picked: drop an unplayed event, keep one that already has games
      if (gid) {
        const { rows: played } = await db.query("SELECT 1 FROM SubGames WHERE GID = $1 LIMIT 1", [gid]);
        if (played.length) await db.query("UPDATE GamePlayers SET Status = 'not_selected' WHERE GID = $1", [gid]);
        else { await db.query("DELETE FROM GamePlayers WHERE GID = $1", [gid]); await db.query("DELETE FROM Games WHERE GID = $1", [gid]); }
      }
      continue;
    }
    const when = zonedToUtc(addDays(weekStart, d - 1), /^\d{1,2}:\d{2}$/.test(cfg.time || "") ? cfg.time : s.default_time);
    const location = String(cfg.location || s.default_location).trim().toLowerCase().slice(0, 100);
    if (gid) await db.query("UPDATE Games SET GameTime = $2, Location = $3 WHERE GID = $1 AND Status = 'scheduled'", [gid, when, location]);
    else gid = (await db.query(
      "INSERT INTO Games (Location, GameTime, Status, CreatedBy, PollWeek, PollDay) VALUES ($1, $2, 'scheduled', $3, $4, $5) RETURNING GID",
      [location, when, adminName, weekStart, d]
    )).rows[0].gid;
    // The confirmation text already told them; a game that is already inside the reminder window must not also
    // trigger a reminder a minute later. Games further out keep their normal reminder.
    const soon = when.getTime() - Date.now() <= (Number(s.reminder_hours) || 24) * 3600e3;
    await db.query("UPDATE Games SET ReminderSentAt = CASE WHEN $2 THEN COALESCE(ReminderSentAt, NOW()) ELSE NULL END WHERE GID = $1", [gid, soon]);
    const { rows: couldPlay } = await db.query("SELECT UID AS uid, Days AS days FROM Availability WHERE WeekStart = $1", [weekStart]);
    const everyone = new Set([...uids, ...couldPlay.filter((a) => toList(a.days).includes(d)).map((a) => a.uid)]);
    for (const uid of everyone) {
      await db.query(
        "INSERT INTO GamePlayers (GID, UID, Status) VALUES ($1, $2, $3) ON CONFLICT (GID, UID) DO UPDATE SET Status = EXCLUDED.Status",
        [gid, uid, uids.includes(uid) ? "selected" : "not_selected"]
      );
      if (uids.includes(uid)) { // a player picked by hand (a substitute, or someone who said no) must show as available that day
        const { rows: cur } = await db.query("SELECT Days AS days FROM Availability WHERE WeekStart = $1 AND UID = $2", [weekStart, uid]);
        const have = toList(cur[0]?.days);
        if (!have.includes(d)) await db.query(
          `INSERT INTO Availability (WeekStart, UID, Days, Status, Raw, UpdatedAt) VALUES ($1, $2, $3, 'manual', '(picked by admin)', NOW())
           ON CONFLICT (WeekStart, UID) DO UPDATE SET Days = $3, UpdatedAt = NOW(),
             Status = CASE WHEN Availability.Status IN ('days', 'manual') THEN Availability.Status ELSE 'manual' END`,
          [weekStart, uid, toStr([...have, d])]
        );
      }
    }
    await db.query("UPDATE GamePlayers SET Status = 'not_selected' WHERE GID = $1 AND Status = 'selected' AND UID <> ALL($2::int[])", [gid, uids]);
  }
  return notifyConfirmed(weekStart);
}

async function notifyConfirmed(weekStart) {
  const s = await getSettings();
  const { rows } = await db.query(
    `SELECT Availability.UID AS uid, Users.Username AS username, Users.PhoneNumber AS phonenumber, Users.SmsOptIn AS smsoptin,
            Availability.NotifiedDays AS notified,
            COALESCE((SELECT STRING_AGG(Games.PollDay::text, ',' ORDER BY Games.PollDay) FROM GamePlayers JOIN Games ON Games.GID = GamePlayers.GID
                      WHERE Games.PollWeek = $1 AND GamePlayers.UID = Availability.UID AND GamePlayers.Status = 'selected'), '') AS now
     FROM Availability JOIN Users ON Users.UID = Availability.UID WHERE Availability.WeekStart = $1`,
    [weekStart]
  );
  let confirmed = 0, removed = 0;
  for (const r of rows) {
    if (r.now === r.notified) continue;
    // Claim the change before texting, so two Confirms at the same moment cannot both send it.
    const claimed = await db.query(
      "UPDATE Availability SET NotifiedDays = $3 WHERE WeekStart = $1 AND UID = $2 AND NotifiedDays IS NOT DISTINCT FROM $4",
      [weekStart, r.uid, r.now, r.notified]
    );
    if (!claimed.rowCount) continue;
    if (r.now) { await sendSmsToUser(r, fill(s.confirm_text, { days: dayList(toList(r.now)), link: link() }), { kind: "week_confirm" }); confirmed++; }
    else if (r.notified) { await sendSmsToUser(r, fill(s.removed_text, { days: dayList(toList(r.notified)), link: link() }), { kind: "week_confirm" }); removed++; }
  }
  return { confirmed, removed };
}

// A one-off text to the players picked for one day (rain, a changed time...). The brand name and the opt-out line are added if the
// admin left them out (carrier rules). Players with texts off are listed so the admin can tell them. The same text to the same day
// twice inside a minute is refused, so a double tap sends once. ponytail: in memory, one server.
const recent = new Map();
async function messageDay(weekStart, day, text) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  const body0 = String(text || "").trim();
  if (!DAYS.includes(day)) throw bad("Pick a day from Monday to Friday");
  if (!body0) throw bad("Write the message first");
  if (body0.length > 280) throw bad("Keep it under 280 characters");
  const { rows: g } = await db.query("SELECT GID AS gid FROM Games WHERE PollWeek = $1 AND PollDay = $2", [weekStart, day]);
  if (!g[0]) throw bad("That day has no event yet. Confirm the schedule first.");
  const body = `${/^BARnBoy Group/i.test(body0) ? body0 : `BARnBoy Group: ${body0}`}${/\bSTOP\b/i.test(body0) ? "" : " Reply STOP to opt out."}`;
  const key = `${g[0].gid}|${body}`;
  if (Date.now() - (recent.get(key) || 0) < 60e3) return { alreadySent: true, sent: 0, skipped: [], text: body };
  recent.set(key, Date.now());
  const { rows: people } = await db.query(
    `SELECT Users.UID AS uid, Users.Username AS username, Users.PhoneNumber AS phonenumber, Users.SmsOptIn AS smsoptin
     FROM GamePlayers JOIN Users ON Users.UID = GamePlayers.UID WHERE GamePlayers.GID = $1 AND GamePlayers.Status = 'selected' ORDER BY Users.Username`, [g[0].gid]
  );
  const can = people.filter((u) => u.smsoptin && u.phonenumber);
  for (const u of can) await sendSmsToUser(u, body, { kind: "week_message", gid: g[0].gid });
  return { alreadySent: false, sent: can.length, skipped: people.filter((u) => !can.includes(u)).map((u) => u.username), text: body };
}

/* ---------- schedule page (any signed-in player) ---------- */

async function getSchedule(weekStart, viewerUid) {
  const { rows } = await db.query(
    `SELECT Games.PollDay AS day, Games.GID AS gid, Games.GameTime AS gametime, Games.Location AS location, Games.Status AS status,
            Users.UID AS uid, Users.Username AS username
     FROM Games JOIN GamePlayers ON GamePlayers.GID = Games.GID AND GamePlayers.Status = 'selected'
     JOIN Users ON Users.UID = GamePlayers.UID WHERE Games.PollWeek = $1 ORDER BY Games.PollDay, Users.Username`,
    [weekStart]
  );
  const byDay = {};
  for (const r of rows) (byDay[r.day] ||= { day: r.day, date: addDays(weekStart, r.day - 1), gid: r.gid, status: r.status, time: r.gametime, location: r.location, players: [], me: false });
  for (const r of rows) { byDay[r.day].players.push(r.username); if (r.uid === viewerUid) byDay[r.day].me = true; }
  return { weekStart, range: range(weekStart), days: Object.values(byDay) };
}

module.exports = { sendBlast, nudge, messageDay, nextBlast, nextMonday, cutoffAfter, stamp, range, link, tick, handleReply, getWeek, setDays, confirmWeek, getSchedule, weekStartFor, openPoll, saveAvailability, parts };
