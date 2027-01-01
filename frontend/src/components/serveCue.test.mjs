import {test} from 'node:test';
import assert from 'node:assert/strict';
import {animals,drawAnimal,countdownTick} from './serveCue.ts';
test('any opening call can be drawn, no immediate repeats',()=>{
 for(const last of [null,...animals]){
  const calls=new Set(Array.from({length:20},(_,i)=>drawAnimal(last,()=>i/20)));
  assert.deepEqual(calls,new Set(animals.filter(a=>a!==last)));
 }
});
test('cue follows eight seconds and capture acknowledgement, late or stale games never sound',()=>{
 assert.equal(countdownTick(0,true),8);
 assert.equal(countdownTick(7500,true),1);
 assert.equal(countdownTick(8000,true),'call');
 assert.equal(countdownTick(8000,false),'hold');
 assert.equal(countdownTick(13333,true),'call');
 assert.equal(countdownTick(22000,true),'expired');
});
