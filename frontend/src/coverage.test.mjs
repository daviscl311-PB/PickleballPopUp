import {test} from 'node:test';
import assert from 'node:assert/strict';
import {coverage,markerPosition} from './coverage.ts';
const clock={startedat:'2026-01-01T12:00Z',endedat:'2026-01-01T12:10Z'};
const clip={status:'verified',video_start:Date.parse(clock.startedat),duration_ms:600000};
test('a cloud-verified upload may start late or end early',()=>{
 for(const seconds of [34,141]){
  const late={...clip,video_start:clip.video_start+seconds*1000};
  assert.match(coverage(late,clock),new RegExp('Partial .*'+seconds+'s'));
  assert.equal(markerPosition(clip.video_start+5000,late),null);
  assert.equal(markerPosition(late.video_start+5000,late),5);
 }
 assert.match(coverage({...clip,duration_ms:440000},clock),/160s early/);
 assert.match(coverage({...clip,interrupted:true},clock),/interrupted/);
 assert.match(coverage({...clip,duration_ms:null},clock),/unknown/);
 assert.equal(markerPosition(clip.video_start+clip.duration_ms,clip),null);
});

test('legacy position edits do not establish missing footage',()=>{
 const c={...clip,video_start:clip.video_start+49000};
 const g={...clock,opening:{confirmedAt:new Date(c.video_start-1000).toISOString()}};
 assert.match(coverage(c,g),/Check first serve/);
 assert.match(coverage({...c,interrupted:true},g),/Partial/);
});
