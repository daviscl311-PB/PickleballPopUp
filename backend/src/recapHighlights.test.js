// Only in-memory fixtures. The recap tests have no database, video provider or SMS transport.
const test=require('node:test');
const assert=require('node:assert/strict');
const api=import('./recapHighlights.mjs');
const drive='https://drive.google.com/file/d/abcDEF01234_567-89/view';
const watch='https://www.youtube.com/watch?v=abcDEF12345';
const short='https://youtu.be/abcDEF12345?si=tracking123';
test('canonical watch and Drive view links strip tracking fields and deduplicate',async()=>{
  const {highlightURL,cleanHighlights,maxClips}=await api;
  assert.deepEqual(cleanHighlights(),[]);
  assert.deepEqual(cleanHighlights([drive+'?usp=sharing',short]),[drive,watch]);
  assert.equal(highlightURL('https://youtube.com/shorts/abcDEF12345?feature=shared'),watch);
  assert.equal(highlightURL('https://m.youtube.com/watch?v=abcDEF12345'),watch);
  assert.throws(()=>cleanHighlights([watch,short]),/duplicate/);
  assert.throws(()=>cleanHighlights(Array(maxClips+1).fill(watch)));
  assert.throws(()=>cleanHighlights({}));
});
test('only ordinary video viewer links are accepted',async()=>{
  const {cleanHighlights,highlightURL}=await api;
  for(const bad of [
    null,{},true,'', 'javascript:alert(0)',watch.replace('https:','http:'),
    'https://example.org/?watch='+watch,'https://youtube.com.evil.example/watch?v=abcDEF12345',
    'https://youtube.com@invalid.example/watch?v=abcDEF12345','https://studio.youtube.com/video/abcDEF12345/edit',
    'https://drive.google.com/drive/folders/abcDEF012345','https://camera.example/#pair=secret',
    drive+'?resourcekey=secret',drive+'#owner',drive+'?access_token=secret',drive+'?pair=code',
    watch+'&v=secondVideo',watch+'&token=secret',watch+'&si=abc&si=def',
    drive.replace('/view','/edit'),watch.replace('watch','%77atch'),watch.replace('watch','w\natch')
  ]) {
    assert.equal(highlightURL(bad),'');
    assert.throws(()=>cleanHighlights([bad]));
  }
});
test('links only appear when the matching recap is approved',async()=>{
  const {publishedHighlights}=await api;
  for (const state of ['draft','skipped','scheduled','approved']) {
    const review={state,scores:'scores',copy:{highlightLinks:[drive]}};
    assert.deepEqual(publishedHighlights(review,'scores'),state==='approved'?[drive]:[]);
    assert.deepEqual(publishedHighlights(review,'updated'),[]);
  }
  assert.deepEqual(publishedHighlights({state:'approved',scores:'a',copy:{highlightLinks:['bad']}},'a'),[]);
});
test('summary controls inclusion, approval steps freeze links and no preview sends a message',async()=>{
  const stub=(name,exports)=>{
    const id=require.resolve('./'+name);
    require.cache[id]={id,filename:id,loaded:true,exports};
  };
  let saved, sent=0;
  const games=[1,2,3,4].map(uid=>({sgid:22,gid:2,uid,username:'Player'+uid,team:uid<3?1:2,s1:9,s2:3}));
  delete process.env.OPENAI_API_KEY;
  stub('auth',{requireUser(){},requireAdmin(){}});
  stub('cover',{mount(){},render:async()=>Buffer.from('same preview')});
  stub('sms',{pictureStatus:async()=>'SMS link only',sendSmsToUser:async()=>{sent++;}});
  stub('db',{query:async(sql,p)=>{
    if(sql.includes('FROM SubGames'))return {rows:games};
    if(sql.startsWith('INSERT INTO RecapReview')){
      saved??={scores:p[1],copy:JSON.parse(p[2]),state:'draft',version:1};
      return {rows:[]};
    }
    if(sql.startsWith('SELECT * FROM RecapReview'))return {rows:[structuredClone(saved)]};
    if(sql.startsWith('SELECT uid,username,xmin'))return {rows:games.map(u=>({uid:u.uid,username:u.username,version:'1'}))};
    if(sql.startsWith('SELECT stage,failure'))return {rows:[]};
    if(sql.includes('SELECT SmsOptIn'))return {rows:[{eligible:true,subscribed:true}]};
    if(sql.startsWith('UPDATE RecapReview SET state=')){
      saved={...saved,state:p[2],copy:JSON.parse(p[3]),version:saved.version+1,picture:p[4]};
      return {rows:[{version:saved.version}]};
    }
    throw Error('Unexpected database call.');
  }});
  const handlers={};
  const add=(name,...rest)=>handlers[name]=rest.at(-1);
  require('./dailyRecap').mount({get:add,post:add,put(){}});
  const date='2026-12-31';
  let current;
  async function call(action,patch={},expected=200){
    const body={date,action,version:current?.version,imageHash:current?.imageHash,...patch};
    const res={code:200,set(){return this},json(data){this.data=data;return this},status(code){this.code=code;return this}};
    await handlers[action?'/api/recap/admin':'/api/recap']({user:{uid:1,username:'Cliff'},body,query:{date}},res);
    assert.equal(res.code,expected,JSON.stringify(res.data?.error));
    if(action&&expected===200)current=res.data;
    return res.data;
  }
  await call('preview');
  await call('save',{copy:{...current.copy,highlightLinks:[drive+'#pair=bad']}},400);
  await call('save',{copy:{...current.copy,highlightLinks:[drive]}});
  assert.deepEqual(saved.copy.highlightLinks,[drive]);
  await call('save',{copy:{...current.copy,highlightLinks:[]}});
  assert.deepEqual(saved.copy.highlightLinks,[]);
  await call('summary',{copy:{...current.copy,highlightLinks:[short]}});
  assert.deepEqual(saved.copy.highlightLinks,[watch]);
  await call('artwork',{copy:{...current.copy,highlightLinks:[drive]}});
  assert.equal(current.step,3);
  assert.deepEqual(saved.copy.highlightLinks,[watch]);
  await call('recipients',{extraIds:[1,3]});
  assert.deepEqual(saved.copy.selected,[1,3]);
  assert.deepEqual(current.copy.highlightLinks,[watch]);
  assert.equal(current.step,4);
  // Edit a clip from the final review without silently selecting every player.
  for (let step=3;step>=1;step--) {
    await call('back',{copy:current.copy});
    assert.equal(current.step,step);
    assert.deepEqual(current.copy.highlightLinks,[watch]);
  }
  await call('summary',{copy:{...current.copy,highlightLinks:[drive]}});
  await call('artwork',{copy:current.copy});
  assert.deepEqual(current.copy.highlightLinks,[drive]);
  assert.deepEqual(current.choices.filter(p=>p.selected).map(p=>p.uid),[1,3]);
  await call('recipients',{extraIds:[1,3]});
  assert.deepEqual(current.copy.highlightLinks,[drive]);
  assert.equal(current.step,4);

  assert.deepEqual((await call('')).highlightLinks,[]);
  saved.state='scheduled';
  assert.deepEqual((await call('')).highlightLinks,[]);
  saved.state='approved';
  assert.deepEqual((await call('')).highlightLinks,[drive]);
  assert.equal(sent,0);
});
