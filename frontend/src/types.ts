export interface Game {
  GID?: number;
  gid?: number;
  Location?: string;
  location?: string;
  GameTime?: string;
  gametime?: string;
  Status?: 'scheduled' | 'in_progress' | 'completed';
  status?: 'scheduled' | 'in_progress' | 'completed';
  CreatedBy?: string;
  createdby?: string;
  Type?: string;
  StartedAt?: string;
  startedat?: string;
  EndedAt?: string;
  endedat?: string;
}

export interface SubGame {
  opening?: { nearTeam:number; near:(string|null)[]; far:(string|null)[]; version:number; confirmedAt?:string } | null;
  sgid: number;
  team1: string[];
  team2: string[];
  team1score: number | null;
  team2score: number | null;
  createdat: string;
  startedat?: string;
  endedat?: string;
  durationminutes?: number;
  status?: 'not_started' | 'in_progress' | 'completed' | 'uncounted';
}

export const wasPlayed = (g: SubGame) => g.status === 'completed' || g.status === 'uncounted';

export interface Player {
  Username?: string;
  username?: string;
  IsWinner?: boolean | null;
  iswinner?: boolean | null;
  Score?: number | null;
  score?: number | null;
}

export interface LeaderboardEntry {
  Username?: string;
  username?: string;
  totalGames?: number;
  totalgames?: number;
  wins?: number;
}

export interface HistoryEntry {
  location?: string;
  Location?: string;
  time?: string;
  GameTime?: string;
  players: string[];
  winner: string | null;
  score: string | null;
}

export interface ChatMessage {
  Username?: string;
  username?: string;
  Content?: string;
  content?: string;
  SentAt?: string;
  sentat?: string;
}

export interface UserProfile {
  uid: number;
  username: string;
  email?: string | null;
  phonenumber?: string | null;
  smsoptin: boolean;
  createdat: string;
}
// Scorekeeping report (format of the sponsor's monthly PDF)
export type GameKind = 'close' | 'blowout' | 'shutout' | null;

export const startLabels = {
  first:'First server', partner:'First server’s partner', receiving:'Receiving team',
  left:'Left facing the net', right:'Right facing the net',
  farLeft:'Far left', farRight:'Far right', nearLeft:'Near left', nearRight:'Near right'
};
export type StartKey = keyof typeof startLabels;
export type CourtStart = {player:string;role:StartKey;side:StartKey;box:StartKey};

export type GameProjection = {win:number;limited:boolean;source:'saved'|'estimated'};
export type ProjectionSummary = {
  met:number;upset:number;even:number;saved:number;estimated:number;limited:number;unavailable:number;
  players:{player:string;n:number;w:number;expected:number;above:number;favW:number;favL:number;dogW:number;dogL:number;evenW:number;evenL:number}[];
  award:{count:number;players:string[]}|null;
  biggest:{gid:number;n:number|null;sgid:number;players:string[];opponents:string[];odds:number;score:string;source:'saved'|'estimated';limited:boolean}[];
};

export interface ReportGame {
  projection?: GameProjection | null;
  starts?: CourtStart[];
  n: number;
  sgid: number;
  team1: string[];
  team2: string[];
  s1: number;
  s2: number;
  kind: GameKind;
}

export interface PlayerStatRow {
  starts?: Partial<Record<StartKey,{n:number;w:number;diff:number}>>;
  player: string;
  w: number;
  l: number;
  winPct: number;
  pf: number;
  pa: number;
  avgF: number;
  avgA: number;
  diff: number;
  srvPct: number;
  rcvPct: number;
  streak: string;
  avgMgn: number;
  closeW: number;
  closeL: number;
}

export type PlayedGame = { elapsedMs: number } & (
  | (ReportGame & { counted: true })
  | (Omit<ReportGame, 's1' | 's2'> & { counted: false; s1: number | null; s2: number | null })
);

export interface SessionReport {
  projectionStats?: ProjectionSummary;
  gid: number;
  location: string;
  gametime: string;
  status: 'scheduled' | 'in_progress' | 'completed';
  played: PlayedGame[];
  sessionStats: PlayerStatRow[];
  games: ReportGame[];
  stats: PlayerStatRow[];
}

export interface ResultsSummary {
  projectionStats?: ProjectionSummary;
  from: string;
  to: string;
  sessions: { gid: number; location: string; gametime: string; played: number; games: number }[];
  stats: PlayerStatRow[];
}
