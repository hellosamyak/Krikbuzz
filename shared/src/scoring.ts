import type {
  BallData,
  Delivery,
  MatchState,
  Score,
  SimState,
} from './types.js';

export const BALLS_PER_OVER = 6;
export const BALLS_PER_INNINGS = 120;
export const MAX_WICKETS = 10;

export class ScoringError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'ScoringError';
  }
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function formatRunRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : Number((runs * BALLS_PER_OVER / legalBalls).toFixed(2));
}

export function getScore(state: MatchState): Score {
  return {
    runs: state.runs,
    wickets: state.wickets,
    overs: formatOvers(state.legalBalls),
    runRate: formatRunRate(state.runs, state.legalBalls),
    target: state.target,
  };
}

export function isInningsOver(state: MatchState): boolean {
  return state.wickets >= MAX_WICKETS
    || state.legalBalls >= BALLS_PER_INNINGS
    || (state.target !== null && state.runs >= state.target);
}

export function canBowl(state: MatchState, bowler: string): boolean {
  return bowler !== state.previousOverBowler;
}

export interface InitialStateParams {
  matchId: string;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  battingOrder: string[];
  target?: number | null;
  sim?: SimState;
}

export function createInitialState(params: InitialStateParams): MatchState {
  if (params.battingOrder.length < 2) {
    throw new ScoringError('INVALID_LINEUP', 'Batting order needs at least two players');
  }
  return {
    matchId: params.matchId,
    innings: params.innings,
    status: 'live',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: params.target ?? null,
    striker: params.battingOrder[0],
    nonStriker: params.battingOrder[1],
    bowler: '',
    previousOverBowler: null,
    battingTeam: params.battingTeam,
    bowlingTeam: params.bowlingTeam,
    battingOrder: [...params.battingOrder],
    nextBatter: 2,
    strikerRuns: 0,
    strikerBalls: 0,
    bowlerRuns: 0,
    bowlerWickets: 0,
    sim: params.sim,
  };
}

export function startNextInnings(state: MatchState, battingOrder: string[]): MatchState {
  if (state.status === 'live') {
    throw new ScoringError('INNINGS_IN_PROGRESS', 'Current innings is still live');
  }
  const innings = state.innings + 1;
  return createInitialState({
    matchId: state.matchId,
    innings,
    battingTeam: state.bowlingTeam,
    bowlingTeam: state.battingTeam,
    battingOrder,
    target: state.innings % 2 === 1 ? state.runs + 1 : null,
  });
}

function validateDelivery(state: MatchState, delivery: Delivery): void {
  const { bat, extras } = delivery.runs;
  if (!Number.isInteger(bat) || !Number.isInteger(extras) || bat < 0 || extras < 0) {
    throw new ScoringError('INVALID_DELIVERY', 'Runs must be non-negative integers');
  }

  const penalty = delivery.extraType === 'wide' || delivery.extraType === 'noball' ? 1 : 0;
  const expectedLegal = penalty === 0;
  if (delivery.legal !== expectedLegal) {
    throw new ScoringError('INVALID_DELIVERY', 'legality does not match extraType');
  }

  if (delivery.extraType === null && extras !== 0) {
    throw new ScoringError('INVALID_DELIVERY', 'Extras require an extraType');
  }
  if ((delivery.extraType === 'bye' || delivery.extraType === 'legbye')
    && (bat !== 0 || extras < 1)) {
    throw new ScoringError('INVALID_DELIVERY', 'Byes and leg byes are extras only');
  }
  if (penalty === 1 && extras < 1) {
    throw new ScoringError('INVALID_DELIVERY', 'Wide and no-ball include a penalty run');
  }

  const runsRun = bat + extras - penalty;
  const wicket = delivery.wicket;
  if (wicket) {
    if (penalty === 1 && wicket.kind !== 'runout') {
      throw new ScoringError('INVALID_WICKET', 'Only run outs are allowed on wides and no-balls');
    }
    if (wicket.kind === 'runout') {
      if (wicket.player !== state.striker && wicket.player !== state.nonStriker) {
        throw new ScoringError('INVALID_WICKET', 'Run out player is not at the crease');
      }
    } else if (wicket.player !== state.striker || runsRun !== 0) {
      throw new ScoringError('INVALID_WICKET', 'Batter dismissal must be of the striker with no runs run');
    }
  }

  const overStart = state.legalBalls % BALLS_PER_OVER === 0;
  if (delivery.bowler !== undefined) {
    if (overStart && delivery.bowler === state.previousOverBowler) {
      throw new ScoringError('CONSECUTIVE_OVER', 'A bowler cannot bowl consecutive overs');
    }
    if (!overStart && delivery.bowler !== state.bowler) {
      throw new ScoringError('INVALID_BOWLER', 'Bowler cannot change mid-over');
    }
  }
}

export function apply(state: MatchState, delivery: Delivery): MatchState {
  if (state.status !== 'live' || isInningsOver(state)) {
    throw new ScoringError('INNINGS_OVER', 'Innings is already over');
  }
  validateDelivery(state, delivery);

  const { bat, extras } = delivery.runs;
  const penalty = delivery.extraType === 'wide' || delivery.extraType === 'noball' ? 1 : 0;
  const runsRun = bat + extras - penalty;
  const bowler = delivery.bowler ?? state.bowler;
  const wicket = delivery.wicket;

  const next: MatchState = {
    ...state,
    battingOrder: [...state.battingOrder],
    runs: state.runs + bat + extras,
    wickets: state.wickets + (wicket ? 1 : 0),
    legalBalls: state.legalBalls + (delivery.legal ? 1 : 0),
    bowler,
    bowlerRuns: state.bowler === bowler ? state.bowlerRuns : 0,
    bowlerWickets: state.bowler === bowler ? state.bowlerWickets : 0,
    strikerRuns: state.strikerRuns + bat,
    strikerBalls: state.strikerBalls + (delivery.extraType === 'wide' ? 0 : 1),
  };

  next.bowlerRuns += bat + (penalty === 1 ? extras : 0);
  if (wicket && wicket.kind !== 'runout') {
    next.bowlerWickets += 1;
  }

  let striker = state.striker;
  let nonStriker = state.nonStriker;
  if (runsRun % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }
  if (wicket && next.wickets < MAX_WICKETS) {
    if (next.nextBatter >= next.battingOrder.length) {
      throw new ScoringError('INVALID_LINEUP', 'No batters left');
    }
    const replacement = next.battingOrder[next.nextBatter];
    next.nextBatter += 1;
    if (striker === wicket.player) striker = replacement;
    else nonStriker = replacement;
  }
  if (next.legalBalls > state.legalBalls && next.legalBalls % BALLS_PER_OVER === 0) {
    [striker, nonStriker] = [nonStriker, striker];
    next.previousOverBowler = bowler;
  }
  next.striker = striker;
  next.nonStriker = nonStriker;

  if (isInningsOver(next)) {
    next.status = next.innings % 2 === 1 ? 'innings_break' : 'finished';
  }
  return next;
}

export interface BallMeta {
  seq: number;
  commentary: string;
}

export function createBallData(
  before: MatchState,
  after: MatchState,
  delivery: Delivery,
  meta: BallMeta,
): BallData {
  return {
    type: 'ball',
    seq: meta.seq,
    matchId: before.matchId,
    innings: before.innings,
    over: Math.floor(before.legalBalls / BALLS_PER_OVER) + 1,
    ball: (before.legalBalls % BALLS_PER_OVER) + 1,
    batter: before.striker,
    nonStriker: before.nonStriker,
    bowler: after.bowler,
    runs: { ...delivery.runs },
    extraType: delivery.extraType,
    wicket: delivery.wicket ? { ...delivery.wicket } : null,
    legal: delivery.legal,
    score: getScore(after),
    commentary: meta.commentary,
  };
}
