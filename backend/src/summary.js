const db = require("./db");
const { sendSmsToUser } = require("./sms");
const { getSettings, fill } = require("./settings");
const { parts, addDays, venueTz } = require("./tz");
const { range } = require("./availability");

const baseUrl = () => process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3001}`;
const mondayOf = (ymd) => { const dow = parts(new Date(`${ymd}T18:00:00Z`)).dow; return addDays(ymd, dow === 0 ? -6 : 1 - dow); };

// Wins and games per player for finished games on venue dates from..to (both included).
async function weekRecords(from, to) {
  const { rows } = await db.query(
    `SELECT Users.UID AS uid, Users.Username AS username, COUNT(DISTINCT sgp.SGID)::int AS g,
            SUM(CASE WHEN sgp.IsWinner THEN 1 ELSE 0 END)::int AS w
     FROM SubGamePlayers sgp JOIN SubGames sg ON sg.SGID = sgp.SGID JOIN Games ON Games.GID = sg.GID JOIN Users ON Users.UID = sgp.UID
     WHERE sg.Status = 'completed' AND (Games.GameTime AT TIME ZONE 'UTC' AT TIME ZONE $1)::date BETWEEN $2 AND $3
     GROUP BY Users.UID, Users.Username`,
    [venueTz(), from, to]
  );
  return rows;
}

// Texts every opted-in player the week's top three, their own record if they played, and the leaderboard link for that week.
// Once per week (the row is claimed first); force (the admin's button) may send again after 2 minutes. Nothing is sent for a week without games.
async function sendSummary(weekStart, now = new Date(), { force = false } = {}) {
  const to = addDays(weekStart, 6);
  const records = await weekRecords(weekStart, to);
  if (!records.length) return { noGames: true, alreadySent: false, sent: 0 };
  const claimed = await db.query(
    `INSERT INTO WeeklySummaries (WeekStart, SentAt) VALUES ($1, $2::timestamp)
     ON CONFLICT (WeekStart) DO UPDATE SET SentAt = $2::timestamp WHERE $3::boolean AND WeeklySummaries.SentAt < $2::timestamp - INTERVAL '2 minutes'
     RETURNING WeekStart`,
    [weekStart, now, force]
  );
  if (!claimed.rows.length) return { noGames: false, alreadySent: true, sent: 0 };
  const s = await getSettings();
  const ranked = [...records].sort((a, b) => b.w / b.g - a.w / a.g || b.w - a.w || b.g - a.g || a.username.localeCompare(b.username));
  const top = ranked.slice(0, 3).map((r) => `${r.username} ${r.w}-${r.g - r.w}`).join(", ");
  const mine = new Map(records.map((r) => [r.uid, r]));
  const link = `${baseUrl()}/leaderboard?from=${weekStart}&to=${to}`;
  const { rows: users } = await db.query("SELECT UID AS uid, Username AS username, PhoneNumber AS phonenumber, SmsOptIn AS smsoptin FROM Users WHERE SmsOptIn = TRUE AND PhoneNumber IS NOT NULL");
  for (const u of users) {
    const r = mine.get(u.uid);
    await sendSmsToUser(u, fill(s.summary_text, { range: range(weekStart), top, you: r ? ` You: ${r.w}-${r.g - r.w}.` : "", link }), { kind: "week_summary" });
  }
  return { noGames: false, alreadySent: false, sent: users.length };
}

// Runs every minute: on summary_day after summary_time, only when the admin switched it on.
async function tick(now = new Date()) {
  const s = await getSettings();
  if (s.summary_auto !== "1") return;
  const p = parts(now);
  const [h, m] = s.summary_time.split(":").map(Number);
  if (p.dow !== Number(s.summary_day) || p.h * 60 + p.min < h * 60 + m) return;
  await sendSummary(mondayOf(p.ymd), now);
}

module.exports = { sendSummary, weekRecords, mondayOf, tick };
