// Run in an isolated process: node --test backend/src/dailyRecap.test.js
// No database connections, network calls or real SMS.
const test = require('node:test');
const assert = require('node:assert/strict');
const sent = [], claimed = new Set();
let games = [], jobs = [];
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
  if(sql.includes("state='scheduled' AND sendAt")||sql.includes('SET artStarted=NULL'))return {rows:[]};
  if(sql.startsWith('SELECT gid,playdate'))return {rows:jobs.slice()};
  if(sql.startsWith('DELETE FROM SessionRecapQueue')){jobs=jobs.filter(j=>j.gid!==params[0]);return {rows:[]};}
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
const { tick, highlights } = require('./dailyRecap');
const atTwo = new Date('2026-12-21T20:00:00Z');

test('empty reports', () => {
  assert.equal(highlights([], [], '2026-12-21').roast, '');

});

test('legacy queue and concurrent timers never send, even with the old flag enabled', async () => {
  process.env.DAILY_RECAP_ENABLED = '1';
  await tick(atTwo);
  assert.equal(sent.length, 0);
  games = [1,2].flatMap(sgid => [1,2,3,4].map(uid => ({
    sgid, gid: sgid, uid, username: 'Player' + uid, team: uid < 3 ? 1 : 2, s1: 9, s2: 5
  })));
  await tick(atTwo); // No session has ended. The old timer must not send.
  assert.equal(sent.length,0);
  jobs=[{gid:1,playdate:'2026-12-21'}];
  process.env.DAILY_RECAP_ENABLED = '0';
  await tick(atTwo);
  process.env.DAILY_RECAP_ENABLED = '1';
  assert.equal(sent.length, 0);
  await Promise.all([tick(atTwo), tick(atTwo)]);
  jobs=[{gid:2,playdate:'2026-12-21'}];
  await tick();
  assert.deepEqual(sent, []);
});

test('3 PM in Chicago follows daylight saving time', () => {
  const {centralThree}=require('./dailyRecap');
  assert.equal(centralThree('2026-12-22').toISOString(),'2026-12-22T21:00:00.000Z');
  assert.equal(centralThree('2026-07-21').toISOString(),'2026-07-21T20:00:00.000Z');
  assert.equal(centralThree('2026-03-08').toISOString(),'2026-03-08T20:00:00.000Z');
  assert.equal(centralThree('2026-11-01').toISOString(),'2026-11-01T21:00:00.000Z');
});
