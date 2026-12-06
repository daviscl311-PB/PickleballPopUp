const db = require("./db");

// Admin-editable settings (message wording and timing). {placeholders} are filled in when texts are sent.
const DEFAULTS = {
  blast_auto: "0",           // "1" = send the weekly blast by itself on blast_day/blast_time. Off until the admin turns it on.
  blast_day: "6",            // weekday of the blast, 0 = Sunday ... 6 = Saturday
  blast_time: "14:00",       // venue time
  cutoff_day: "0",           // replies after this weekday and time are kept but marked late
  cutoff_time: "17:00",      // venue time; the first such moment after the blast
  nudge_auto: "1",           // "1" = text the players who have not answered, shortly before the cutoff (only once a poll was sent)
  nudge_hours: "4",          // ... this many hours before the cutoff
  summary_auto: "0",         // "1" = text the week's results and the leaderboard link by itself. Off until the admin turns it on.
  summary_day: "5",
  summary_time: "21:00",
  default_time: "18:00",     // time and place given to a confirmed day unless the admin changes them
  default_location: "court 1",
  reminder_hours: "24",      // day-before reminder goes out this long before the game
  ack_replies: "1",          // "1" = text back after a reply ("Got it ...")
  blast_text: "BARnBoy Group: which days can you play {range}? Reply with days like M T W Th F, or None. Reply STOP to opt out.",
  confirm_text: "BARnBoy Group: you've been selected for {days}. Full schedule: {link} Reply STOP to opt out.",
  removed_text: "BARnBoy Group: update, you're no longer scheduled for {days}. Schedule: {link}",
  ack_days_text: "BARnBoy Group: got it, {days}. Reply again to change.",
  ack_none_text: "BARnBoy Group: got it, no days this week. Reply again to change.",
  nudge_text: "BARnBoy Group: reminder, which days can you play {range}? Reply with days like M T W Th F, or None. Replies close {cutoff}. Reply STOP to opt out.",
  summary_text: "BARnBoy Group: results for {range}. Top: {top}.{you} Full leaderboard: {link} Reply STOP to opt out.",
  unclear_text: "BARnBoy Group: sorry, didn't catch that. Reply with days like M T W Th F, or None.",
};

async function getSettings() {
  const { rows } = await db.query("SELECT Key AS key, Value AS value FROM Settings");
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}

const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const RULES = {
  blast_auto: [/^[01]$/, "must be on or off"],
  ack_replies: [/^[01]$/, "must be on or off"],
  blast_time: [HHMM, "must look like 14:00"],
  default_time: [HHMM, "must look like 18:00"],
  blast_day: [/^[0-6]$/, "must be a weekday"],
  cutoff_day: [/^[0-6]$/, "must be a weekday"],
  summary_day: [/^[0-6]$/, "must be a weekday"],
  cutoff_time: [HHMM, "must look like 17:00"],
  summary_time: [HHMM, "must look like 21:00"],
  nudge_auto: [/^[01]$/, "must be on or off"],
  summary_auto: [/^[01]$/, "must be on or off"],
  nudge_hours: [/^\d{1,2}$/, "must be a whole number of hours"],
  reminder_hours: [/^\d{1,3}$/, "must be a whole number of hours"],
};

// Only known keys, only strings, trimmed, length-limited and checked (a bad time would silently stop the Sunday send).
async function saveSettings(input) {
  for (const key of Object.keys(DEFAULTS)) {
    if (typeof input[key] !== "string") continue;
    const v = input[key].trim();
    if (RULES[key] && !RULES[key][0].test(v)) { const e = new Error(`${key.replace(/_/g, " ")} ${RULES[key][1]}`); e.status = 400; throw e; }
    if (!v) { const e = new Error(`${key.replace(/_/g, " ")} cannot be empty`); e.status = 400; throw e; }
    await db.query(
      "INSERT INTO Settings (Key, Value) VALUES ($1, $2) ON CONFLICT (Key) DO UPDATE SET Value = EXCLUDED.Value",
      [key, input[key].trim().slice(0, 400)]
    );
  }
  return getSettings();
}

const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

module.exports = { DEFAULTS, getSettings, saveSettings, fill };
