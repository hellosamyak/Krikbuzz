export type HealthResponse = { status: 'ok' };

export type ApiError = { error: { code: string; message: string } };

export type ExtraType = null | 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped' | 'hitwicket';

export interface Wicket {
  kind: WicketKind;
  player: string;
}

export interface Runs {
  bat: number;
  extras: number;
}

export interface Score {
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
}

export type MatchStatus = 'live' | 'innings_break' | 'finished';

export interface Delivery {
  runs: Runs;
  extraType: ExtraType;
  wicket: Wicket | null;
  legal: boolean;
  bowler?: string;
}

export interface BallData {
  type: 'ball';
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runs: Runs;
  extraType: ExtraType;
  wicket: Wicket | null;
  legal: boolean;
  score: Score;
  commentary: string;
}

export interface SimState {
  scriptIndex: number;
  rngState: number;
  gameNo: number;
}

export interface MatchState {
  matchId: string;
  innings: number;
  status: MatchStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  previousOverBowler: string | null;
  battingTeam: string;
  bowlingTeam: string;
  battingOrder: string[];
  nextBatter: number;
  strikerRuns: number;
  strikerBalls: number;
  bowlerRuns: number;
  bowlerWickets: number;
  sim?: SimState;
}
