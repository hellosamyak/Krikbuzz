import { describe, expect, it } from 'vitest';
import {
  apply,
  canBowl,
  createBallData,
  createInitialState,
  formatOvers,
  formatRunRate,
  getScore,
  ScoringError,
  startNextInnings,
} from './scoring.js';
import type { BallData, Delivery, MatchState } from './types.js';

const TEAM_A = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11'];
const TEAM_B = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11'];

function state(overrides: Partial<MatchState> = {}): MatchState {
  return {
    ...createInitialState({
      matchId: 'demo',
      innings: 1,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      battingOrder: TEAM_A,
    }),
    bowler: 'B1',
    ...overrides,
  };
}

function delivery(overrides: Partial<Delivery> = {}): Delivery {
  return {
    runs: { bat: 0, extras: 0 },
    extraType: null,
    wicket: null,
    legal: true,
    ...overrides,
  };
}

describe('formatting', () => {
  it('formats overs from legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(75)).toBe('12.3');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('formats run rate to 2 dp and 0 with no legal balls', () => {
    expect(formatRunRate(0, 0)).toBe(0);
    expect(formatRunRate(11, 0)).toBe(0);
    expect(formatRunRate(10, 7)).toBe(8.57);
    expect(formatRunRate(120, 120)).toBe(6);
  });
});

describe('apply scoring', () => {
  it('adds wide penalty plus runs taken, keeps ball slot, does not count ball faced', () => {
    const before = state();
    const after = apply(before, delivery({
      runs: { bat: 0, extras: 3 },
      extraType: 'wide',
      legal: false,
    }));
    expect(after.runs).toBe(3);
    expect(after.legalBalls).toBe(0);
    expect(after.strikerBalls).toBe(0);
    expect(after.striker).toBe(before.striker);
    expect(after.bowlerRuns).toBe(3);
    expect(getScore(after).overs).toBe('0.0');

    const afterOdd = apply(after, delivery({
      runs: { bat: 0, extras: 2 },
      extraType: 'wide',
      legal: false,
    }));
    expect(afterOdd.runs).toBe(5);
    expect(afterOdd.striker).toBe('A2');
    expect(afterOdd.strikerBalls).toBe(0);
    expect(getScore(afterOdd).overs).toBe('0.0');
  });

  it('adds no-ball penalty plus bat runs and counts a ball faced', () => {
    const before = state();
    const after = apply(before, delivery({
      runs: { bat: 2, extras: 1 },
      extraType: 'noball',
      legal: false,
    }));
    expect(after.runs).toBe(3);
    expect(after.legalBalls).toBe(0);
    expect(after.strikerRuns).toBe(2);
    expect(after.strikerBalls).toBe(1);
    expect(after.striker).toBe('A1');
    expect(after.bowlerRuns).toBe(3);

    const afterOdd = apply(after, delivery({
      runs: { bat: 1, extras: 1 },
      extraType: 'noball',
      legal: false,
    }));
    expect(afterOdd.runs).toBe(5);
    expect(afterOdd.striker).toBe('A2');
    expect(afterOdd.strikerBalls).toBe(2);
    expect(afterOdd.legalBalls).toBe(0);
  });

  it('counts leg byes as extras, not batter runs or bowler runs', () => {
    const after = apply(state(), delivery({
      runs: { bat: 0, extras: 3 },
      extraType: 'legbye',
      legal: true,
    }));
    expect(after.runs).toBe(3);
    expect(after.legalBalls).toBe(1);
    expect(after.strikerRuns).toBe(0);
    expect(after.strikerBalls).toBe(1);
    expect(after.bowlerRuns).toBe(0);
    expect(after.striker).toBe('A2');
    expect(getScore(after)).toEqual({
      runs: 3, wickets: 0, overs: '0.1', runRate: 18, target: null,
    });
  });

  it('does not credit run outs to the bowler and allows them on wides and no-balls', () => {
    const before = state();
    const after = apply(before, delivery({
      wicket: { kind: 'runout', player: 'A1' },
    }));
    expect(after.wickets).toBe(1);
    expect(after.bowlerWickets).toBe(0);
    expect(after.striker).toBe('A3');
    expect(after.nonStriker).toBe('A2');

    const onNoBall = apply(after, delivery({
      runs: { bat: 0, extras: 1 },
      extraType: 'noball',
      legal: false,
      wicket: { kind: 'runout', player: 'A2' },
    }));
    expect(onNoBall.wickets).toBe(2);
    expect(onNoBall.bowlerWickets).toBe(0);
    expect(onNoBall.nonStriker).toBe('A4');

    expect(() => apply(state(), delivery({
      runs: { bat: 0, extras: 1 },
      extraType: 'wide',
      legal: false,
      wicket: { kind: 'bowled', player: 'A1' },
    }))).toThrowError(ScoringError);
  });

  it('swaps strike at the end of an over and forbids consecutive overs', () => {
    let s = state();
    for (let i = 0; i < 5; i += 1) {
      s = apply(s, delivery());
    }
    expect(s.striker).toBe('A1');
    const sixth = apply(s, delivery({ bowler: 'B1' }));
    expect(sixth.legalBalls).toBe(6);
    expect(sixth.striker).toBe('A2');
    expect(sixth.nonStriker).toBe('A1');
    expect(sixth.previousOverBowler).toBe('B1');
    expect(canBowl(sixth, 'B1')).toBe(false);
    expect(canBowl(sixth, 'B2')).toBe(true);
    expect(() => apply(sixth, delivery({ bowler: 'B1' })))
      .toThrowError(expect.objectContaining({ code: 'CONSECUTIVE_OVER' }));
    expect(() => apply(s, delivery({ bowler: 'B2' })))
      .toThrowError(expect.objectContaining({ code: 'INVALID_BOWLER' }));

    let oddOver = state();
    for (let i = 0; i < 5; i += 1) oddOver = apply(oddOver, delivery());
    const overWithSingle = apply(oddOver, delivery({ runs: { bat: 1, extras: 0 } }));
    expect(overWithSingle.striker).toBe('A1');
    expect(overWithSingle.nonStriker).toBe('A2');
  });

  it('ends the innings at 10 wickets and starts the chase with a target', () => {
    let s = state();
    for (let i = 0; i < 10; i += 1) {
      const bowler = i < 6 ? 'B1' : 'B2';
      s = apply(s, delivery({
        bowler: i % 6 === 0 ? bowler : undefined,
        wicket: { kind: 'bowled', player: s.striker },
      }));
    }
    expect(s.wickets).toBe(10);
    expect(s.status).toBe('innings_break');
    expect(() => apply(s, delivery())).toThrowError(ScoringError);

    const chase = startNextInnings(s, TEAM_B);
    expect(chase.innings).toBe(2);
    expect(chase.status).toBe('live');
    expect(chase.battingTeam).toBe('Team B');
    expect(chase.bowlingTeam).toBe('Team A');
    expect(chase.target).toBe(1);
    expect(chase.striker).toBe('B1');
    expect(chase.nonStriker).toBe('B2');
    expect(chase.runs).toBe(0);
    expect(chase.legalBalls).toBe(0);
  });

  it('ends a chase once the target is reached and resets for a new game', () => {
    const chase = state({
      innings: 2,
      battingTeam: 'Team B',
      bowlingTeam: 'Team A',
      battingOrder: TEAM_B,
      bowler: 'A1',
      target: 5,
    });
    const won = apply(chase, delivery({ runs: { bat: 5, extras: 0 } }));
    expect(won.runs).toBe(5);
    expect(won.status).toBe('finished');
    expect(() => apply(won, delivery())).toThrowError(ScoringError);

    const nextGame = startNextInnings(won, TEAM_A);
    expect(nextGame.innings).toBe(3);
    expect(nextGame.target).toBeNull();
    expect(nextGame.battingTeam).toBe('Team A');
    expect(nextGame.status).toBe('live');
  });

  it('ends an innings at 120 legal balls', () => {
    let s = state();
    for (let i = 0; i < 120; i += 1) {
      s = apply(s, delivery({ bowler: i % 12 < 6 ? 'B1' : 'B2' }));
    }
    expect(s.legalBalls).toBe(120);
    expect(getScore(s).overs).toBe('20.0');
    expect(s.status).toBe('innings_break');
  });

  it('is pure and produces ball JSON with score and legal-ball slot', () => {
    const before = state();
    const snapshot = structuredClone(before);
    const d = delivery({ runs: { bat: 4, extras: 0 }, bowler: 'B1' });
    const after = apply(before, d);
    expect(before).toEqual(snapshot);
    expect(after).not.toBe(before);

    const ball = createBallData(before, after, d, { seq: 1, commentary: 'four' });
    expect(ball).toEqual({
      type: 'ball',
      seq: 1,
      matchId: 'demo',
      innings: 1,
      over: 1,
      ball: 1,
      batter: 'A1',
      nonStriker: 'A2',
      bowler: 'B1',
      runs: { bat: 4, extras: 0 },
      extraType: null,
      wicket: null,
      legal: true,
      score: getScore(after),
      commentary: 'four',
    });

    const wide = delivery({
      runs: { bat: 0, extras: 1 },
      extraType: 'wide',
      legal: false,
    });
    expect(createBallData(after, apply(after, wide), wide, { seq: 2, commentary: 'wide' }).ball).toBe(2);
  });
});

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomDelivery(s: MatchState, rng: () => number, bowlers: string[]): Delivery {
  const extraRoll = rng();
  let extraType: Delivery['extraType'] = extraRoll < 0.72
    ? null
    : extraRoll < 0.80 ? 'wide'
      : extraRoll < 0.87 ? 'noball'
        : extraRoll < 0.94 ? 'bye' : 'legbye';

  let bat = extraType === null ? Math.floor(rng() * 7) : 0;
  if (extraType === 'noball') bat = Math.floor(rng() * 5);
  let extras = extraType === 'wide' || extraType === 'noball'
    ? 1 + Math.floor(rng() * 3)
    : extraType === 'bye' || extraType === 'legbye' ? 1 + Math.floor(rng() * 3) : 0;

  let wicket: Delivery['wicket'] = null;
  if (rng() < 0.05 && s.wickets < 9) {
    if (extraType === 'wide' || extraType === 'noball' || rng() < 0.5) {
      wicket = { kind: 'runout', player: rng() < 0.5 ? s.striker : s.nonStriker };
    } else {
      extraType = null;
      bat = 0;
      extras = 0;
      const kinds = ['bowled', 'caught', 'lbw', 'stumped'] as const;
      wicket = { kind: kinds[Math.floor(rng() * kinds.length)], player: s.striker };
    }
  }

  const legal = extraType !== 'wide' && extraType !== 'noball';
  const overStart = s.legalBalls % 6 === 0;
  const bowler = overStart
    ? bowlers.filter((b) => canBowl(s, b))[Math.floor(rng() * 4)]
    : undefined;
  return { runs: { bat, extras }, extraType, wicket, legal, bowler };
}

describe('1000 random balls recount', () => {
  it('matches an independent recount from the ball list', () => {
    const rng = makeRng(42069);
    const bowlers = TEAM_B.slice(0, 5);
    const orders = [TEAM_A, TEAM_B];
    let s = state();
    const balls: BallData[] = [];

    for (let seq = 1; seq <= 1000; seq += 1) {
      if (s.status !== 'live') {
        s = startNextInnings(s, orders[(s.innings + 1) % 2]);
      }
      const d = randomDelivery(s, rng, bowlers);
      const next = apply(s, d);
      balls.push(createBallData(s, next, d, { seq, commentary: 'ball' }));
      s = next;
    }

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    let currentInnings = balls[0].innings;
    for (let i = 0; i < balls.length; i += 1) {
      const b = balls[i];
      if (b.innings !== currentInnings) {
        currentInnings = b.innings;
        runs = 0;
        wickets = 0;
        legalBalls = 0;
      }
      expect(b.seq).toBe(i + 1);
      expect(b.over).toBe(Math.floor(legalBalls / 6) + 1);
      expect(b.ball).toBe((legalBalls % 6) + 1);
      expect(b.score.runs).toBe(runs + b.runs.bat + b.runs.extras);
      runs += b.runs.bat + b.runs.extras;
      wickets += b.wicket ? 1 : 0;
      legalBalls += b.legal ? 1 : 0;
      expect(b.score.overs).toBe(formatOvers(legalBalls));
      expect(b.score.runRate).toBe(formatRunRate(runs, legalBalls));
    }

    expect(s.runs).toBe(runs);
    expect(s.wickets).toBe(wickets);
    expect(s.legalBalls).toBe(legalBalls);
    expect(getScore(s)).toEqual({
      runs,
      wickets,
      overs: formatOvers(legalBalls),
      runRate: formatRunRate(runs, legalBalls),
      target: s.target,
    });
    expect(s.striker).not.toBe(s.nonStriker);
    expect(s.battingOrder).toContain(s.striker);
    expect(s.battingOrder).toContain(s.nonStriker);
  });
});
