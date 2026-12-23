const sharp=require('sharp');
const type=require('opentype.js');
const path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const db=require('./db');
const font=(name,weight=400)=>type.loadSync(path.join(__dirname,'../node_modules/@fontsource',name,'files',name+'-latin-'+weight+'-normal.woff'));
const title=font('unifrakturmaguntia'), bold=font('anton'), copy=font('source-serif-4',800);
const ink='#101e2a',red='#b62a1c',paper='#ffe8bc',green='#115853';
sharp.cache(false);
function print(t,f,x,y,w,h,color=ink){
  const glyphs=f.getPath(String(t),0,0,90,{kerning:true});
  const b=glyphs.getBoundingBox(),s=Math.min(w/(b.x2-b.x1||1),h/(b.y2-b.y1||1));
  return '<path fill="'+color+'" transform="translate('+x+' '+y+') scale('+s+') translate('+(-(b.x1+b.x2)/2)+' '+(-(b.y1+b.y2)/2)+')" d="'+glyphs.toPathData(2)+'"/>';
}
const name=p=>p.player.length>15?p.player.slice(0,14)+'…':p.player;
const record=p=>p.w+'–'+p.l;
function editorial({date,stats}){
  const ranked=[...stats].sort((a,b)=>b.w*(a.w+a.l)-a.w*(b.w+b.l)||b.diff-a.diff||b.w-a.w);
  const best=ranked[0], low=ranked.at(-1), closer=[...stats].sort((a,b)=>b.closeW-a.closeW||a.closeL-b.closeL||b.w-a.w)[0];
  const which=low.w===0&&low.l>=3?0:best.l===0?1:low.closeL>=2?2:3;
  const star=which===0&&closer.closeW>=2&&closer.closeL===0?closer:best;
  const a=name(star),b=name(low);
  const [headline,sub,quip,scene]=[
    [a+' closes. '+b+' forecloses.',star.closeW>=2&&!star.closeL?a+' went '+star.closeW+'–0 in close games.':a+' went '+record(star)+' in the BARn.',b+' went '+record(low)+'. The keys are due back by noon.','a winner with giant landlord keys and a loser packing a box of pickleballs'],
    [a+' takes the throne',a+' went unbeaten at '+record(star)+'.',b+' has been appointed Minister of Excuses.','a player on a throne made of pickleball paddles and a rival bowing'],
    [b+' demands a recount',a+' finished '+record(star)+'. '+b+' lost '+low.closeL+' close games.','The line judge has requested legal representation.','a frustrated player inspecting a line with a massive magnifying glass'],
    [a+' takes the hardware',a+' finished '+record(star)+'. '+b+' went '+record(low)+'.','The consolation trophy is actual size.','a huge gold trophy and a miniature consolation pickle']
  ][which];
  if(ranked.every(p=>p.w*(best.w+best.l)===best.w*(p.w+p.l)))return {which:2,headline:'Nobody wins the argument',sub:'Everybody finished with the same win percentage.',quip:'The committee has ordered a rematch.',scene:'two players examining a line with a magnifying glass'};
  return {which,headline,sub,quip,scene};
}
function shirtNames(view,scene,selected=[]){
  if(selected.length)return selected;
  const text=scene.toLowerCase();
  const mentioned=view.stats.map(p=>p.player).filter(name=>{
    const words=text.split(/[^a-z0-9]+/).join(' ');
    return (' '+words+' ').includes(' '+name.toLowerCase().split(/[^a-z0-9]+/).join(' ')+' ');
  });
  return [...new Set([...mentioned,...view.stats.map(p=>p.player)])].slice(0,Math.min(4,Math.max(2,mentioned.length)));
}
async function art(scene,shirts=[]){
  const cast=shirts.length?shirts.map((name,i)=>'Figure '+(i+1)+' from left: '+JSON.stringify(name.toUpperCase())).join('. '):'';
  const prompt=[
    'Single wide vintage sports newspaper editorial cartoon. Adult recreational pickleball players in a rustic timber barn gym. Cream paper, dramatic navy ink outlines, dot halftone comic shading, hilarious expressive faces, perforated yellow pickleballs. No borders.',
    'Scene concept: '+scene,
    cast?'Draw exactly '+shirts.length+' featured adults. Match actions to the named people. Adapt the concept to this cast. Shirt lettering is mandatory and overrides any no-text direction. From left to right: '+cast+'. Each wears a different solid contrasting team shirt with their own exact name in large bold uppercase block letters across their chest or upper back. Face each shirt toward the viewer. Keep arms, paddles and props clear of the names. Show each name exactly once. No other lettering, labels, numbers or words.':'No lettering.'
  ].join(' ');
  const r=await fetch('https://api.openai.com/v1/images/generations',{method:'POST',signal:AbortSignal.timeout(90000),
    headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.RECAP_IMAGE_MODEL||'gpt-image-2',size:'1536x1024',quality:'medium',n:1,
      prompt})});
  if(!r.ok)throw Error('Image provider '+r.status);
  const raw=(await r.json()).data[0].b64_json;
  return sharp(Buffer.from(raw,'base64')).resize(1056,704).png().toBuffer();
}
async function render(view,generate=false){
  const {headline,sub,quip,which,scene}=view.review||editorial(view);
  let image;
  if(view.review?.art)image=await sharp(Buffer.from(view.review.art.split(',')[1],'base64'),{limitInputPixels:4000000}).resize(1056,704).png().toBuffer();
  if(generate&&process.env.OPENAI_API_KEY)try{image=await art(scene,shirtNames(view,scene));}catch{console.warn('Using house illustration');}
  if(!image&&which>=4){
    const sheet=sharp(path.join(__dirname,'plays.jpg'));
    const {width,height}=await sheet.metadata();
    const w=Math.floor(width/2),h=Math.floor(height/2);
    image=await sheet.extract({left:w*(which%2)+16,top:h*Math.floor((which-4)/2)+16,width:w-32,height:h-32}).resize(1056,704).png().toBuffer();
  }
  if(!image)image=await sharp(path.join(__dirname,'plates.png')).extract({left:4+768*(which%2),top:4+512*Math.floor(which/2),width:760,height:504}).resize(1056,704).png().toBuffer();
  const day=new Date(view.date+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  const rows=Math.ceil(view.stats.length/3),height=1220+rows*94;
  let svg='<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+height+'"><rect width="100%" height="100%" fill="'+paper+'"/>';
  const bar=(y,c=ink)=>'<rect x="12" y="'+y+'" width="1056" height="5" fill="'+c+'"/>';
  svg+=print('The BARn Burner',title,540,84,1030,142)+bar(165,red)+bar(175);
  svg+=print(day.toUpperCase()+'   •   FAIRHOPE, AL   •   '+view.gameCount+' GAME'+(view.gameCount===1?'':'S'),copy,540,208,1010,35)+bar(236);
  svg+=print(headline.toUpperCase(),bold,540,309,1044,110,red);
  svg+=print(sub,copy,540,1128,1024,46)+print(quip,copy,540,1176,1024,42);
  svg+='<rect x="12" y="1207" width="1056" height="'+(height-1218)+'" fill="'+green+'"/>';
  for(let i=0;i<view.stats.length;i++){
    const p=view.stats[i],n=Math.min(3,view.stats.length-3*Math.floor(i/3));
    svg+=print(name(p).toUpperCase()+'  '+record(p),bold,540+(i%3-(n-1)/2)*348,1237+Math.floor(i/3)*94,320,36,paper);
    const rating=p.barRank?'BAR '+p.bar.toFixed(1)+'  #'+p.barRank:'BAR unranked';
    svg+=print(rating,copy,540+(i%3-(n-1)/2)*348,1277+Math.floor(i/3)*94,320,26,paper);
  }
  const composite=await sharp(Buffer.from(svg+'</svg>')).composite([{input:image,left:12,top:384}]).png().toBuffer();
  for(const q of [87,78,64,48]){
    const jpg=await sharp(composite).jpeg({quality:q,mozjpeg:true}).toBuffer();
    if(jpg.length<590000)return jpg;
  }
  return sharp(composite).resize(800).jpeg({quality:65}).toBuffer();
}
const key=v=>v.jpg?createHash("sha256").update(v.jpg).digest("hex"):createHash('sha256').update(JSON.stringify([v.date,v.gameCount,v.stats])).digest('hex');
async function stored(v){
  return (await db.query("SELECT token,picture FROM RecapCovers WHERE edition=$1 AND expires>NOW()",[key(v)])).rows[0];
}
async function media(v,base){
  try{
    let row=await stored(v);
    if(!row){
      const picture=v.jpg||await render(v,true);
      await db.query('DELETE FROM RecapCovers WHERE expires<=NOW()');
      await db.query('INSERT INTO RecapCovers(edition,token,picture) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[key(v),randomBytes(24).toString('hex'),picture]);
      row=await stored(v);
    }
    return new URL('/api/edition/'+row.token+'.jpg',base).href;
  }catch(e){console.error('Cover unavailable:',e.message);return null;}
}
function mount(app){
  app.get('/api/edition/:token.jpg',async(req,res)=>{
    if(!/^[a-f0-9]{48}$/.test(req.params.token))return res.sendStatus(404);
    try{
      const {rows:[row]}=await db.query('SELECT picture FROM RecapCovers WHERE token=$1 AND expires>NOW()',[req.params.token]);
      if(!row)return res.sendStatus(404);
      res.set({'Content-Type':'image/jpeg','Cache-Control':'private, max-age=900','X-Robots-Tag':'noindex','Content-Disposition':'inline; filename="BARn-Burner.jpg"'}).send(row.picture);
    }catch{res.sendStatus(503);}
  });
}
module.exports={shirtNames,art,render,stored,media,mount};
