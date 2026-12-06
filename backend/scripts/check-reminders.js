// Checks the weekly blast day, the reply cutoff, the reminder to players who have not answered, and the weekly results text.
// Runs in-process in dry-run mode (no server, no text provider) and pretends it is a day in 2031, so it never touches a real week.
//   node scripts/check-reminders.js
// Creates throwaway rm_* users and games, changes the Settings rows it needs and puts them back.
require("dotenv").config({ quiet: true });
process.env.SMS_DRY_RUN = "1";
const assert = require("assert");
const db = require("../src/db");
const { getSettings, saveSettings } = require("../src/settings");
const av = require("../src/availability");
const summary = require("../src/summary");
const { addDays, zonedToUtc } = require("../src/tz");

const run = Date.now().toString().slice(-6);
const SAT = (() => { let d = "2031-03-01"; while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 6) d = addDays(d, 1); return d; })();
const SUN = addDays(SAT, 1), MON = addDays(SAT, 2), FRI = addDays(SAT, 6), SUN2 = addDays(SAT, 8), MON2 = addDays(SAT, 9);
const at = (ymd, hhmm) => zonedToUtc(ymd, hhmm);
const KEYS = ["blast_auto", "blast_day", "blast_time", "cutoff_day", "cutoff_time", "nudge_auto", "nudge_hours", "summary_auto", "summary_day", "summary_time"];
const names = ["a", "b", "c", "d", "e"].map((x) => `rm_${run}_${x}`);
const [a, b, c, d, e] = names;
const startedAt = new Date(Date.now() - 5000);
let saved;

const cleanup = async () => {
  await db.query("DELETE FROM Games WHERE Location = $1", [`rm ${run}`]);
  await db.query("DELETE FROM Availability WHERE WeekStart = ANY($1::date[])", [[MON, MON2]]);
  await db.query("DELETE FROM WeeklyPolls WHERE WeekStart = ANY($1::date[])", [[MON, MON2]]);
  await db.query("DELETE FROM WeeklySummaries WHERE WeekStart = ANY($1::date[])", [[MON, MON2, addDays(MON, 14)]]);
  await db.query("DELETE FROM SmsLog WHERE Kind LIKE 'week_%' AND CreatedAt >= $1", [startedAt]);
  await db.query("DELETE FROM Users WHERE Username LIKE $1", [`rm_${run}_%`]);
  if (saved) {
    await db.query("DELETE FROM Settings WHERE Key = ANY($1::text[])", [KEYS]);
    for (const [k, v] of Object.entries(saved)) await db.query("INSERT INTO Settings (Key, Value) VALUES ($1, $2)", [k, v]);
  }
};
const sent = async (kind) => (await db.query("SELECT Username AS u, Body AS body FROM SmsLog WHERE Kind = $1 AND Direction = 'out' AND Status = 'dry_run' AND CreatedAt >= $2", [kind, startedAt])).rows
  .filter((r) => names.includes(r.u));

(async () => {
  assert.equal((await db.query("SELECT 1 FROM WeeklyPolls WHERE WeekStart = ANY($1::date[])", [[MON, MON2]])).rows.length, 0, "test weeks already in use");
  saved = Object.fromEntries((await db.query("SELECT Key, Value FROM Settings WHERE Key = ANY($1::text[])", [KEYS])).rows.map((r) => [r.key, r.value]));
  await saveSettings({ blast_auto: "1", blast_day: "6", blast_time: "14:00", cutoff_day: "0", cutoff_time: "17:00", nudge_auto: "1", nudge_hours: "4", summary_auto: "0", summary_day: "5", summary_time: "21:00" });

  const uid = {};
  for (const [i, n] of names.entries()) {
    uid[n] = (await db.query("INSERT INTO Users (Username, PhoneNumber, SmsOptIn) VALUES ($1, $2, $3) RETURNING UID", [n, `559${run}${i}`.slice(0, 11), n !== e])).rows[0].uid;
  }

  // 1. the blast day and the week it asks about
  assert.equal(av.nextMonday(SAT), MON, "a Saturday blast asks about the Monday in two days");
  assert.equal(av.nextMonday(SUN), MON, "a Sunday blast asks about tomorrow's Monday");
  assert.equal(av.nextMonday(MON), addDays(MON, 7), "a Monday blast asks about next week");
  await av.tick(at(SAT, "13:59"));
  assert.equal((await db.query("SELECT 1 FROM WeeklyPolls WHERE WeekStart = $1", [MON])).rows.length, 0, "nothing before the blast time");
  await av.tick(at(SUN, "14:30"));
  assert.equal((await db.query("SELECT 1 FROM WeeklyPolls WHERE WeekStart = $1", [MON])).rows.length, 0, "nothing on a day that is not the blast day (blast_day is Saturday)");
  await av.tick(at(SAT, "14:00"));
  const poll = (await db.query("SELECT SentAt AS sentat, CutoffAt AS cutoffat FROM WeeklyPolls WHERE WeekStart = $1", [MON])).rows[0];
  assert(poll, "the Saturday blast created the poll for Monday's week");
  assert.equal(poll.cutoffat.getTime(), at(SUN, "17:00").getTime(), "replies close Sunday 5 PM");
  assert.deepEqual((await sent("week_blast")).map((m) => m.u).sort(), [a, b, c, d].sort(), "everyone opted in is asked; the player with texts off is not");
  await av.tick(at(SAT, "14:05"));
  assert.equal((await sent("week_blast")).length, 4, "a second tick does not send it again");

  // 2. who answered: b picked days, c said none, d wrote something unreadable. a never answered, e has texts off.
  for (const [n, kind, days] of [[b, "days", "1,3"], [c, "none", ""], [d, "unclear", ""]]) await db.query("INSERT INTO Availability (WeekStart, UID, Days, Status, Raw) VALUES ($1, $2, $3, $4, 'x')", [MON, uid[n], days, kind]);

  // 3. the reminder: not before cutoff minus 4 hours, then once, only to players who have not answered
  await av.tick(at(SUN, "12:59"));
  assert.equal((await sent("week_nudge")).length, 0, "too early: 5 PM minus 4 hours is 1 PM");
  await av.tick(at(SUN, "13:00"));
  const nudged = await sent("week_nudge");
  assert.deepEqual(nudged.map((m) => m.u), [a], "only the player who has not answered is reminded (not b, c, d, or e who has texts off)");
  assert(/Sun 5:00 PM/.test(nudged[0].body) && nudged[0].body.startsWith("BARnBoy Group") && /Reply STOP/.test(nudged[0].body), "the text names the brand, the cutoff and the opt-out: " + nudged[0].body);
  await av.tick(at(SUN, "13:01"));
  assert.equal((await sent("week_nudge")).length, 1, "the reminder goes out once");
  const t0 = at(SUN, "13:01");
  assert.equal((await av.nudge(MON, t0, { force: true })).alreadySent, true, "the admin's button: a double click does not send twice");
  const again = await av.nudge(MON, new Date(t0.getTime() + 3 * 60e3), { force: true });
  assert(!again.alreadySent && (await sent("week_nudge")).length === 2, "...but the admin can send it again later");
  await db.query("INSERT INTO Availability (WeekStart, UID, Days, Status, Raw) VALUES ($1, $2, '2', 'days', 'T')", [MON, uid[a]]);
  await av.nudge(MON, new Date(t0.getTime() + 10 * 60e3), { force: true });
  assert.equal((await sent("week_nudge")).length, 2, "a player who has answered since is not reminded again");

  // 4. a late manual blast: no nagging at once, and no cutoff a week away
  assert.equal(av.cutoffAfter(at(MON, "10:00"), await getSettings()).getTime(), at(MON, "16:00").getTime(), "blast on Monday morning: 6 hours, not next Sunday");
  await av.sendBlast(MON2, at(SUN2, "16:00"));
  const late = (await db.query("SELECT CutoffAt AS cutoffat FROM WeeklyPolls WHERE WeekStart = $1", [MON2])).rows[0];
  assert.equal(late.cutoffat.getTime(), at(SUN2, "17:00").getTime(), "sent Sunday 4 PM: closes Sunday 5 PM");
  const before = (await sent("week_nudge")).length;
  await av.tick(at(SUN2, "16:30"));
  await av.tick(at(SUN2, "17:30"));
  assert.equal((await sent("week_nudge")).length, before, "a blast one hour before the cutoff is not nagged, and nothing is sent after the cutoff");
  await saveSettings({ nudge_auto: "0" });
  await db.query("UPDATE WeeklyPolls SET NudgeSentAt = NULL WHERE WeekStart = $1", [MON]);
  await db.query("DELETE FROM Availability WHERE WeekStart = $1 AND UID = $2", [MON, uid[a]]);
  await av.tick(at(SUN, "14:00"));
  assert.equal((await sent("week_nudge")).length, before, "automatic reminders can be switched off");
  await saveSettings({ nudge_auto: "1" });

  // 5. settings are validated
  for (const bad of [{ blast_day: "7" }, { blast_day: "Saturday" }, { cutoff_time: "5pm" }, { nudge_hours: "x" }, { summary_time: "25:00" }]) {
    await assert.rejects(saveSettings(bad), /must/, JSON.stringify(bad));
  }

  // 6. the weekly results text: a Tuesday with two finished games
  const gid = (await db.query("INSERT INTO Games (Location, GameTime, Status) VALUES ($1, $2, 'completed') RETURNING GID", [`rm ${run}`, at(addDays(MON, 1), "18:00")])).rows[0].gid;
  for (const [s1, s2, t1, t2] of [[11, 5, [a, b], [c, d]], [11, 9, [a, c], [b, d]]]) {
    const sg = (await db.query("INSERT INTO SubGames (GID, Team1Score, Team2Score, Status) VALUES ($1, $2, $3, 'completed') RETURNING SGID", [gid, s1, s2])).rows[0].sgid;
    for (const [team, list] of [[1, t1], [2, t2]]) for (const n of list) await db.query("INSERT INTO SubGamePlayers (SGID, UID, Team, IsWinner) VALUES ($1, $2, $3, $4)", [sg, uid[n], team, (team === 1) === (s1 > s2)]);
  }
  assert.equal(summary.mondayOf(FRI), MON, "the week of a Friday starts on its Monday");
  assert.equal(summary.mondayOf(SUN2), MON, "...and a Sunday belongs to the week before it");
  await saveSettings({ summary_auto: "0" });
  await summary.tick(at(FRI, "21:30"));
  assert.equal((await sent("week_summary")).length, 0, "the results text is off until switched on");
  await saveSettings({ summary_auto: "1", summary_day: "5", summary_time: "21:00" });
  await summary.tick(at(FRI, "20:59"));
  await summary.tick(at(SAT, "21:30"));
  assert.equal((await sent("week_summary")).length, 0, "not before the time, not on another day");
  await summary.tick(at(FRI, "21:00"));
  const res = await sent("week_summary");
  assert.deepEqual(res.map((m) => m.u).sort(), [a, b, c, d].sort(), "every opted-in player gets it, not the player with texts off: " + JSON.stringify(res.map((m) => m.u)) + " records " + JSON.stringify(await summary.weekRecords(MON, addDays(MON, 6))));
  const mine = Object.fromEntries(res.map((m) => [m.u, m.body]));
  assert(mine[a].includes(`Top: ${a} 2-0, ${b} 1-1, ${c} 1-1.`), "top three by win rate: " + mine[a]);
  assert(mine[a].includes("You: 2-0.") && mine[d].includes("You: 0-2."), "each player sees their own record");
  assert(mine[a].includes(`/leaderboard?from=${MON}&to=${addDays(MON, 6)}`), "the link opens the leaderboard for that week");
  assert(mine[a].startsWith("BARnBoy Group") && /Reply STOP/.test(mine[a]));
  await summary.tick(at(FRI, "21:10"));
  assert.equal((await sent("week_summary")).length, 4, "once per week");
  assert.equal((await summary.sendSummary(MON, at(FRI, "21:01"), { force: true })).alreadySent, true, "the admin's button: not twice inside 2 minutes");
  assert.equal((await summary.sendSummary(MON, at(FRI, "21:20"), { force: true })).alreadySent, false, "...but again later if wanted");
  const empty = await summary.sendSummary(addDays(MON, 14), at(FRI, "21:30"));
  assert.equal(empty.noGames, true, "a week with no games sends nothing");
  assert.equal((await db.query("SELECT 1 FROM WeeklySummaries WHERE WeekStart = $1", [addDays(MON, 14)])).rows.length, 0, "and does not use up that week");

  console.log("OK: blast day and week, cutoff day and time, reminder only to players who have not answered (once, timed, switchable), weekly results text (once, personal record, leaderboard link)");
})().catch((err) => { console.error("FAIL:", err.message); process.exitCode = 1; }).finally(async () => { await cleanup().catch((x) => console.error("cleanup:", x.message)); process.exit(); });
