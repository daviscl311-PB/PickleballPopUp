import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraSignal, canSetUp, chooseSession, monitorPath, setupPath, setupSessions} from '../src/courtStatus.ts';

const now=Date.parse('2027-01-02T00:30:00Z'); // Jan 1 at 6:30 pm Central
const event=(gid,hours,status='scheduled',createdby='Cliff')=>({
  gid,gametime:new Date(now+hours*3600000).toISOString(),status,createdby,
});
const input=[event(1,-24,'completed'),event(2,-2),event(3,20),event(4,5,'scheduled','Barry'),event(5,40)];
const hosted=setupSessions(input,'cliff',false);

test('Only hosts and admins see equipment controls',()=>{
  assert.ok(canSetUp({CreatedBy:'CLIFF'},'Cliff',false));
  assert.ok(!canSetUp({},null,true));
  assert.ok(!canSetUp({},' ',false));
  assert.deepEqual(hosted.map(e=>e.id),['5','3','2','1']);
  assert.equal(setupSessions(input,'admin',true).length,5);
  assert.deepEqual(setupSessions(input,'unknown',false),[]);
});
test('Court Setup prioritizes an in-progress event, then today at the venue, then the nearest future session',()=>{
  assert.equal(chooseSession(setupSessions([...input,event(8,-5,'in_progress')],'Cliff',false),null,now).id,'8');
  assert.equal(chooseSession(hosted,null,now).id,'2');
  assert.equal(chooseSession(hosted,null,now+9*3600000).id,'3');
  assert.equal(chooseSession(hosted,null,now+90*3600000),undefined);
});
test('An explicit link maintains its own session and never falls through to a different court',()=>{
  assert.equal(chooseSession(hosted,'3',now).id,'3');
  assert.equal(chooseSession(hosted,'1',now).status,'completed');
  for(const invalid of ['','4','99','22&event=2'])assert.equal(chooseSession(hosted,invalid,now),undefined);
  assert.equal(setupPath(22),'/court-setup?event=22');
  assert.equal(new URL(monitorPath('22')).searchParams.get('event'),'22');
});
test('Recording badges require a live acknowledgement for the confirmed game',()=>{
  const c={online:true,state:'recording',sgid:'123'};
  assert.equal(cameraSignal(c,123).tone,'recording');
  assert.equal(cameraSignal(c,122).tone,'check');
  assert.equal(cameraSignal(c).tone,'check');
  assert.equal(cameraSignal({...c,online:false},123).repair,true);
  assert.equal(cameraSignal({...c,state:'ready'},123).label,'Awaiting recording');
  assert.equal(cameraSignal({...c,state:'ready'}).tone,'ready');
  assert.equal(cameraSignal({...c,state:'saving'}).label,'Saving');
  for(const state of ['offline','error'])assert.equal(cameraSignal({...c,state}).repair,true);
});
