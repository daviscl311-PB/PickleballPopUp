import {test} from 'node:test'
import assert from 'node:assert/strict'
import {videoClock} from './videoClock.ts'
const start=Date.parse('2026-12-30T17:00:00Z')
const confirmed={sgid:101,status:'in_progress',startedat:new Date(start).toISOString(),opening:{confirmedAt:new Date(start).toISOString()}}
const manual={sgid:'101',startAt:start-5000}
const ended={...confirmed,status:'completed',endedat:new Date(start+60000).toISOString()}
const next={...confirmed,sgid:102,startedat:new Date(start+120000).toISOString()}
test('manual clock freezes at the saved score timestamp, not the poll time',()=>{
 assert.equal(videoClock([confirmed],manual,null,start+40000).elapsed,45000)
 for(const now of [start+61000,start+100000,start+10000000]) {
  const stopped=videoClock([ended],manual,null,now)
  assert.equal(stopped.state,'ended')
  assert.equal(stopped.elapsed,65000)
 }
})
test('manual clock also stops for uncounted test or real games',()=>{
 assert.equal(videoClock([{...ended,status:'uncounted'}],manual,null,start+90000).elapsed,65000)
})
test('the next game never inherits the old clock, and cannot sync before confirmation',()=>{
 assert.equal(videoClock([ended,next],manual,null,start+130000).startAt,null)
 assert.equal(videoClock([ended,{...next,opening:null}],manual,null,start+130000).state,'waiting')
 assert.equal(videoClock([ended],null,null,start+90000).elapsed,null)
})
test('automatic sync takes precedence and stays frozen using the saved clip record',()=>{
 const v={online:true,state:'recording',sgid:101,videoStart:start+2000}
 assert.equal(videoClock([confirmed],manual,v,start+10000).elapsed,8000)
 const saved={online:true,state:'ready',sgid:null,videoStart:null,clips:[{sgid:101,video_start:start+2000,status:'verified'}]}
 assert.equal(videoClock([ended],manual,saved,start+90000).elapsed,58000)
 assert.equal(videoClock([ended,next],manual,saved,start+130000).elapsed,null)
})
test('stale camera status from another game cannot affect current video timestamps',()=>{
 const v={online:true,state:'recording',sgid:101,videoStart:start+2000}
 assert.equal(videoClock([ended,next],null,v,start+130000).source,null)
})
test('private practice or completed event with no current game is idle and safe',()=>{
 assert.equal(videoClock([],manual,null,start+100000).state,'idle')
 assert.equal(videoClock([{...ended,endedat:null}],manual,null,start+100000).elapsed,null)
})
