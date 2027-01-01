type ClipTime={status:string,video_start:number,duration_ms?:number|null,interrupted?:boolean};
type Clock={startedat:string|null,endedat:string|null,opening?:{confirmedAt?:string}|null};
export function coverage(c:ClipTime,g:Clock){
 const start=Date.parse(g.startedat||''),end=Date.parse(g.endedat||'');
 // Some older games were timed before positions were confirmed or corrected.
 // Retain the official clock and do not claim missing points from that alone.
 const confirmed=Date.parse(g.opening?.confirmedAt||'');
 const late=c.video_start-start,ms=c.duration_ms;
 const differentClocks=Number.isFinite(confirmed)&&Math.abs(confirmed-start)>15000;
 const checkClock=differentClocks&&late>15000&&c.video_start-confirmed<=15000;
 const gaps:string[]=[];
 if(c.interrupted)gaps.push('interrupted');
 if(late>15000&&!checkClock)gaps.push('starts '+Math.round(late/1000)+'s after '+(differentClocks?'game clock':'confirmation'));
 if(ms!=null&&ms>0&&end-c.video_start-ms>15000)gaps.push('ends '+Math.round((end-c.video_start-ms)/1000)+'s early');
 if(gaps.length)return 'Partial · '+gaps.join(' · ');
 if(c.status==='recording'&&g.endedat)return 'Save unconfirmed · check camera';
 if(checkClock)return 'Check first serve · game clock started '+Math.round(late/1000)+'s before video. Position time differs.';
 if(ms==null||ms<=0||!Number.isFinite(end-start)||end<=start)return 'Coverage unknown';
 if(ms<60000)return 'Short clip · check first and last rally';
 return 'No large timing gaps detected';
}
export function markerPosition(tapped:number,c:ClipTime){
 const ms=tapped-c.video_start;
 return Number.isFinite(ms)&&ms>=0&&(c.duration_ms==null||ms<c.duration_ms)?ms/1000:null;
}
