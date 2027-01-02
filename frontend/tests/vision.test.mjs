import test from 'node:test';
import assert from 'node:assert/strict';
import {assemble,selectItems} from '../src/visionArchive.ts';

const base = Date.parse('2027-02-14T17:00Z');
const clip = (camera_name,offset=0,duration_ms=60_000,status='verified') => ({
  clip:camera_name+'-'+offset,camera_name,video_start:base+offset,duration_ms,status,interrupted:false,
});
const tap = (ms,opts={}) => ({
  marker:'tap-'+ms,kind:'Body Bag',player:'B',tapped:base+ms,video:null,...opts,
});
const game = (sgid,number,opts={}) => ({
  sgid,number,team1:['A','B'],team2:['C','D'],team1score:7,team2score:11,
  status:'completed',startedat:new Date(base).toISOString(),endedat:null,
  clips:[],markers:[],scoreOnly:false,...opts,
});
const day = (id,date,games) => ({id,day:date,status:'completed',place:'Court',games});
const point = (index,startMs,opts={}) => ({
  index,startMs,endMs:startMs+5_000,sgid:100,game:1,rally:index+1,
  seconds:5,labels:[],shots:3,note:'',saved:false,...opts,
});
const catalog = (event,date,g,points) => ({event,day:date,games:[g],points});
const bodies = {tag:'Body Bag'};

test('An indexed game replaces the raw recording and matches tags on the correct time base',()=>{
  const g = game(100,1,{
    clips:[clip('Sideline'),clip('Baseline',10_000),clip('Baseline',1,60_000,'local')],
    markers:[
      tap(2_000), // -8s on the late baseline
      tap(2_001,{player:'b'}),
      tap(8_000,{video:0,kind:'Net Cord'}), // zero is a valid elapsed time
      tap(7_000,{video:24_000,player:null}), // post-point tap, before the next serve
      tap(9_000,{video:26_000,kind:'Outburst'}), // in a long break
      tap(40_000,{kind:'Winner'}),
    ],
  });
  const points = [
    point(0,-9_000,{labels:[{kind:'Body Bag',player:'B'}]}),
    point(1,0),
    point(2,10_000),
    point(3,30_000),
  ];
  const events = [day(7,'2027-02-14',[g])];
  const catalogs = [catalog(7,events[0].day,g,points)];
  const before = JSON.stringify({events,catalogs});
  const results = assemble(events,catalogs);
  assert.deepEqual(results.map(x=>x.labels.map(l=>l.kind)),[['Body Bag'],['Net Cord'],['Body Bag'],['Winner']]);
  assert.equal(results[2].point.labels[0].player,'');
  assert.deepEqual(results.map(x=>x.point.index),[0,1,2,3]);
  assert.equal(selectItems(results).length,4);
  assert.equal(JSON.stringify({events,catalogs}),before);
});

test('Catalog-only sessions and fallback game clocks never cross dates or game IDs',()=>{
  const g = game(100,1,{startedat:null,opening:{confirmedAt:new Date(base).toISOString()},markers:[tap(1_000)]});
  const c = catalog(7,'2027-02-14',g,[point(0,0)]);
  assert.equal(assemble([], [c])[0].event.id,7);
  assert.equal(assemble([day(7,c.day,[g])],[c])[0].labels.length,1);
  assert.deepEqual(assemble([day(7,'2027-02-15',[g])],[c]),[]);
  const other = game(101,2,{clips:[clip('Baseline')]});
  const result = assemble([day(7,c.day,[other]),day(8,c.day,[g])],[c]);
  assert.deepEqual(result.map(r=>[r.game.sgid,r.point?.index]),[[100,0],[101,undefined]]);
  assert.equal(result[0].labels.length,0);
  assert.equal(result[0].event.games.length,2);
});

test('Uncut replays have one game, one playable moment per timestamp, and no out-of-coverage tags',()=>{
  const first = tap(5_000);
  const g = game(100,1,{
    clips:[clip('Baseline',10_000,40_000),clip('Right',0,58_000)],
    markers:[first,first,tap(5_000,{marker:'same-time'}),tap(5_000,{marker:'other-label',kind:'Winner'}),
      tap(24_000),tap(52_000),tap(58_000),tap(-5_000)],
  });
  const items = assemble([day(1,'2027-03-14',[
    g,game(101,2,{scoreOnly:true}),game(102,3,{clips:[clip('Left',0,9000,'uploading')],markers:[first]})
  ])],[]);
  assert.equal(items.length,4);
  assert.equal(new Set(items.map(x=>x.id)).size,4);
  assert.equal(items[1].labels.length,2);
  assert.deepEqual(selectItems(items).map(x=>x.clip.camera_name),['Baseline']);
  assert.deepEqual(selectItems(items,bodies).map(x=>[x.clip.camera_name,x.at]),[['Right',0],['Baseline',6],['Right',44]]);
  assert.deepEqual(selectItems(items,{longest:true}),[]);
});

test('Month, day, event, on-court player and tag filters intersect across sessions',()=>{
  const g = game(100,1);
  const labels = [{kind:'Body Bag',player:'B'}];
  const items = assemble([],[
    catalog(9,'2027-01-28',g,[point(0,0,{labels})]),
    catalog(8,'2027-02-21',{...g,team1:['X','B']},[point(0,0,{labels})]),
    catalog(7,'2027-02-14',g,[point(0,0,{labels}),point(1,9_000,{saved:true}),point(2,18_000,{note:'long'})]),
  ]);
  assert.deepEqual(selectItems(items,{...bodies,month:'2027-02'}).map(r=>r.event.id),[8,7]);
  assert.deepEqual(selectItems(items,{...bodies,month:'2027-02',player:' a '}).map(r=>r.event.id),[7]);
  assert.equal(selectItems(items,{player:'C'}).length,5);
  assert.equal(selectItems(items,{day:'2027-02-14',highlights:true}).length,2);
  assert.equal(selectItems(items,{tag:'All tags'}).length,3);
  assert.equal(selectItems(items,{tag:'Saved'})[0].point.rally,2);
  assert.equal(selectItems(items,{event:9,day:'2027-02-14'}).length,0);
  assert.equal(selectItems(items,{tag:'Body'}).length,0);
});

test('Longest ranks known shot counts, breaks ties by length and preserves chronological rally order otherwise',()=>{
  const items = assemble([],[
    catalog(1,'2027-01-01',game(100,1),[
      point(0,0,{shots:4,seconds:10}),point(1,20_000,{shots:9,seconds:9}),
      point(2,40_000,{shots:4,seconds:11}),point(3,60_000,{shots:null,seconds:20}),
    ])
  ]);
  assert.deepEqual(selectItems(items,{longest:true}).map(r=>r.point.rally),[2,3,1]);
  assert.deepEqual(selectItems(items).map(r=>r.point.rally),[1,2,3,4]);
});
