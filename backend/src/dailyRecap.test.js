// Run in an isolated process: node --test backend/src/dailyRecap.test.js
// No database connections, network calls or real SMS.
const test = require('node:test');
const assert = require('node:assert/strict');
const sent = [], claimed = new Set();
let games = [];
const eligible = new Set([1, 3, 5]); // 5 is scheduled but did not play
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
stub('./auth', { requireUser() {} });
stub('./sms', { async sendSmsToUser(user, body) {
  sent.push({ uid: user.uid, body });
  return 'dry_run';
} });
stub('./db', { async query(sql, params) {
  if (sql.includes('FROM SubGames')) {
    assert.match(sql, /sg.Status = 'completed'/);
    assert.equal(params[1], '2026-12-21');
    return { rows: games };
  }
  if (sql.includes('WITH claimed')) {
    assert.match(sql, /SmsOptIn AND DailyRecapPhone=PhoneNumber::text/);
    assert.match(sql, /ON CONFLICT DO NOTHING/);
    const uid = params[1];
    if (!eligible.has(uid) || claimed.has(uid)) return { rows: [] };
    claimed.add(uid);
    return { rows: [{ uid }] };
  }
  assert.match(sql, /UPDATE DailyRecapDelivery/);
  assert.equal(params[2], 'dry_run');
  return { rows: [] };
} });
process.env.VENUE_TZ = 'America/Chicago';
process.env.PUBLIC_BASE_URL = 'https://example.invalid';
const { tick, deliveryWindow, highlights } = require('./dailyRecap');
const atTwo = new Date('2026-12-21T20:00:00Z');

test('empty reports and local delivery hours', () => {
  assert.equal(highlights([], [], '2026-12-21').roast, '');
  assert.deepEqual([13,14,19,20].map(h => deliveryWindow({ h })), [false,true,true,false]);
});

test('completed players only, separate consent, one text per player across sessions and concurrent ticks', async () => {
  process.env.DAILY_RECAP_ENABLED = '1';
  await tick(atTwo);
  assert.equal(sent.length, 0);
  games = [1,2].flatMap(sgid => [1,2,3,4].map(uid => ({
    sgid, gid: sgid, uid, username: 'Player' + uid, team: uid < 3 ? 1 : 2, s1: 9, s2: 5
  })));
  process.env.DAILY_RECAP_ENABLED = '0';
  await tick(atTwo);
  process.env.DAILY_RECAP_ENABLED = '1';
  await tick(new Date('2026-12-21T19:55:00Z'));
  assert.equal(sent.length, 0);
  await Promise.all([tick(atTwo), tick(atTwo)]);
  await tick(new Date('2026-12-21T20:05:00Z'));
  assert.deepEqual(sent.map(x => x.uid).sort(), [1,3]);
  assert.ok(sent.find(x => x.uid === 1).body.includes('2-0 (+8)'));
  assert.ok(sent.find(x => x.uid === 3).body.includes('0-2 (-8)'));
  assert.ok(sent.every(x => x.body.includes('/history?recap=2026-12-21')));
});
