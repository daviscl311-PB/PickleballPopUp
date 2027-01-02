export type Clip = {
  available?:boolean;
  clip:string; camera_name:string|null; status:string;
  video_start:number; duration_ms:number|null; interrupted:boolean;
};
export type Marker = {
  marker:string; kind:string; player:string|null; tapped:number; video:number|null;
};
type Match = {
  sgid:number; number:number; team1:string[]; team2:string[];
  team1score:number|null; team2score:number|null;
};
export type Game = Match & {
  status:string; startedat:string|null; endedat:string|null; scoreOnly:boolean;
  opening?:{confirmedAt:string}|null; clips:Clip[]; markers:Marker[];
};
export type ArchiveEvent = {id:number; day:string; status:string; place:string; games:Game[]};
export type Label = {kind:string; player:string};
export type Point = {
  start:number; end:number; total:number; hits:number[]; sideOnly:boolean; cuts:[number,number,string][]; available?:boolean; publicReplay?:boolean; personal?:Label[]; revision?:number;
  index:number; sgid:number; game:number; rally:number; shots:number|null;
  seconds:number; startMs:number; endMs:number; labels:Label[]; note:string; saved:boolean;
};
export type Catalog = {event:number; day:string; points:Point[]; games:Match[]};
export type Item = {
  event:ArchiveEvent; game:Game; point?:Point; clip?:Clip; at?:number;
  labels:Label[]; id:string;
};
export type Filter = {
  month?:string; day?:string; player?:string; tag?:string;
  longest?:boolean; highlights?:boolean; event?:number;
};

const name = (value:string) => value.trim().toLowerCase();
const baseline = (clip:Clip) => /\bbase[ -]?line\b/i.test(clip.camera_name ?? '');
function addLabel(labels:Label[], {kind,player}:Label|Marker) {
  const who = player?.trim() ?? '';
  if (!labels.some(l => l.kind === kind && name(l.player) === name(who))) {
    labels.push({kind,player:who});
  }
}

function indexed(items:Item[], event:ArchiveEvent, game:Game, points:Point[], clips:Clip[]) {
  // Offsets refer to the uncut recording. A late baseline can make the first
  // few offsets negative even though the edited replay includes those points.
  const zero = clips[0]?.video_start ?? Date.parse(game.startedat ?? game.opening?.confirmedAt ?? '');
  const ordered = points.slice().sort((a,b) => a.startMs-b.startMs);
  const merged = ordered.map(p => {
    const labels:Label[] = [];
    for (const label of p.labels) addLabel(labels,label);
    return {...p,personal:p.labels,labels};
  });
  for (const marker of game.markers) {
    const ms = marker.video ?? marker.tapped-zero;
    if (!Number.isFinite(ms)) continue;
    // Same convention as Court Remote CSV import. Allow a tap just after a
    // point, but never carry it into the next point or across a long break.
    let i = merged.length-1;
    while (i>=0 && merged[i].startMs>ms) i--;
    if (i>=0 && ms<=merged[i].endMs+10_000) addLabel(merged[i].labels,marker);
  }
  for (const point of merged) {
    items.push({id:event.id+':'+game.sgid+':r'+point.rally,event,game,point,labels:point.labels});
  }
}

function uncut(items:Item[], event:ArchiveEvent, game:Game, clips:Clip[]) {
  if (!clips.length) return;
  const id = event.id+':'+game.sgid;
  items.push({event,game,id,clip:clips[0],labels:[]});
  const moments = new Map<string,Item>();
  const seen = new Set<string>();
  for (const marker of game.markers) {
    if (seen.has(marker.marker)) continue;
    seen.add(marker.marker);
    // Use wall time for angle-specific seeking. The clock on the remote
    // might have followed a different camera than the one with coverage.
    const clip = clips.find(c => {
      const elapsed = marker.tapped-c.video_start;
      return elapsed>=0 && (c.duration_ms == null || elapsed<c.duration_ms);
    });
    if (!clip) continue;
    const at = Math.max(0,(marker.tapped-clip.video_start)/1000-8);
    const key = id+':m'+marker.tapped;
    const moment = moments.get(key) ?? {id:key,event,game,clip,at,labels:[]};
    addLabel(moment.labels,marker);
    moments.set(key,moment);
  }
  items.push(...moments.values());
}

export function assemble(events:ArchiveEvent[], catalogs:Catalog[]):Item[] {
  const result:Item[] = [];
  const sessions = new Map(events.map(e => [e.id,e]));
  const catalogsByEvent = new Map<number,Catalog>();
  for (const catalog of catalogs) {
    const existing = sessions.get(catalog.event);
    if (existing && existing.day!==catalog.day) continue;
    if (!existing) sessions.set(catalog.event,{
      id:catalog.event,day:catalog.day,status:'completed',place:'',games:[]
    });
    catalogsByEvent.set(catalog.event,catalog);
  }
  for (const e of sessions.values()) {
    const catalog = catalogsByEvent.get(e.id);
    const games = new Map(e.games.map(g => [g.sgid,g]));
    const byGame = new Map<number,Point[]>();
    for (const match of catalog?.games ?? []) {
      if (!games.has(match.sgid)) games.set(match.sgid,{
        ...match,status:'completed',startedat:null,endedat:null,scoreOnly:false,clips:[],markers:[]
      });
    }
    for (const p of catalog?.points ?? []) {
      const points = byGame.get(p.sgid) ?? [];
      points.push(p);
      byGame.set(p.sgid,points);
    }
    const event = {...e,games:[...games.values()].sort((a,b) => a.number-b.number)};
    for (const game of event.games) {
      const clips = game.clips.filter(c => c.status==='verified' && c.clip && Number.isFinite(c.video_start)
        && (c.duration_ms==null || c.duration_ms>0))
        .sort((a,b) => Number(a.available===false)-Number(b.available===false) || Number(baseline(b))-Number(baseline(a)) || a.video_start-b.video_start);
      const points = byGame.get(game.sgid);
      if (points) indexed(result,event,game,points,clips);
      else uncut(result,event,game,clips);
    }
  }
  return result;
}

export function selectItems(items:Item[], filter:Filter = {}):Item[] {
  const {month,day,tag,longest,highlights,event} = filter;
  const player = name(filter.player ?? '');
  return items.filter(item => {
    if (event!=null && item.event.id!==event) return false;
    if (day && item.event.day!==day || month && item.event.day.slice(0,7)!==month) return false;
    if (player && ![...item.game.team1,...item.game.team2].some(p => name(p)===player)) return false;
    if (longest && item.point?.shots==null) return false;
    if (tag==='Saved') return !!item.point?.saved;
    if (tag==='All tags') return item.labels.length>0;
    if (tag) return item.labels.some(l => l.kind===tag);
    if (highlights) return item.labels.length>0 || !!item.point?.saved;
    // Raw marker moments are separate results only when looking for a tag.
    return item.at===undefined;
  }).sort((a,b) => {
    if (longest && a.point && b.point) {
      const rank = (b.point.shots ?? 0)-(a.point.shots ?? 0) || b.point.seconds-a.point.seconds;
      if (rank) return rank;
    }
    return b.event.day.localeCompare(a.event.day) || b.event.id-a.event.id ||
      a.game.number-b.game.number || (a.point?.rally ?? 0)-(b.point?.rally ?? 0) ||
      (a.at ?? 0)-(b.at ?? 0);
  });
}
