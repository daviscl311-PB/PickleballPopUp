import type {Game} from './types';

export type Camera = {
  device:string;
  name:string;
  transport?:'phone'|'dji';
  online:boolean;
  state:string;
  primary:boolean;
  sgid:number|string|null;
  label?:string;
  detail?:string;
  removable?:boolean;
};

export type CourtStatus = {paired:boolean; cameras?:Camera[]};
export const cameraSite = 'https://barn-court-cam.feynylon16.chatgpt.site';
export const setupPath = (id:string|number) => '/court-setup?event='+encodeURIComponent(String(id));
export const monitorPath = (id:string) => cameraSite+'/?role=vision&tab=live&event='+encodeURIComponent(id);

export function canSetUp(game:Game, username:string|null, isAdmin:boolean) {
  const host = (game.createdby ?? game.CreatedBy ?? '').trim().toLowerCase();
  const user=username?.trim().toLowerCase();
  return !!user && (isAdmin || host === user);
}

export function setupSessions(games:Game[], username:string|null, isAdmin:boolean) {
  return games.filter(game=>canSetUp(game,username,isAdmin)).map(game=>({
    id: String(game.gid ?? game.GID ?? ''),
    status: game.status ?? game.Status,
    place: game.location ?? game.Location ?? '',
    time: Date.parse(game.gametime ?? game.GameTime ?? ''),
  })).filter(game=>game.id && !!game.status && Number.isFinite(game.time))
    .sort((a,b)=>b.time-a.time);
}

const venueDay = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'});

export function chooseSession(sessions:ReturnType<typeof setupSessions>, requested:string|null, now:number) {
  // Never quietly issue camera actions for a different event when following a link.
  if(requested!==null)return sessions.find(s=>s.id===requested);
  const scheduled=sessions.filter(s=>s.status==='scheduled');
  const today=venueDay.format(now);
  return sessions.find(s=>s.status==='in_progress')
    ?? scheduled.find(s=>s.time<=now && venueDay.format(s.time)===today)
    ?? [...scheduled].reverse().find(s=>s.time>=now);
}

// The server may still be saving the previous game when a new one starts.
export function cameraSignal(camera:Pick<Camera,'online'|'state'|'sgid'>, currentGame?:number|string) {
  if(!camera.online || camera.state==='offline')return {label:'Offline',tone:'check',repair:true};
  if(camera.state==='error')return {label:'Needs attention',tone:'check',repair:true};
  if(camera.state==='recording')return currentGame!=null && String(currentGame)===String(camera.sgid)
    ? {label:'Recording',tone:'recording'}
    : {label:'Check game',tone:'check'};
  if(camera.state==='saving')return {label:'Saving',tone:'idle'};
  if(camera.state==='ready')return currentGame==null
    ? {label:'Ready',tone:'ready'}
    : {label:'Awaiting recording',tone:'check'};
  return {label:'Waiting',tone:'idle'};
}
