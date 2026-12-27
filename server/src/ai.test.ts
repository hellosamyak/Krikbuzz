import { describe, expect, it } from 'vitest';
import type { BallData } from '@krikbuzz/shared';
import { validCommentaryLine } from './commentary.js';
import { recountAnswer } from './routes/ask.js';

function ball(seq: number, batter: string, bat: number, bowler = 'A'): BallData {
  return {
    type: 'ball',
    seq,
    matchId: 'test',
    innings: 1,
    over: 1,
    ball: seq,
    batter,
    nonStriker: 'Other',
    bowler,
    runs: { bat, extras: 0 },
    extraType: null,
    wicket: null,
    legal: true,
    score: { runs: bat, wickets: 0, overs: '0.1', runRate: bat * 6, target: null },
    commentary: '',
  };
}

describe('AI checks', () => {
  it('recounts the top scorer from stored balls', () => {
    const balls = [
      ball(1, 'Aarav Mehta', 4),
      ball(2, 'Aarav Mehta', 6),
      ball(3, 'Rohan Vale', 2),
    ];
    const answer = recountAnswer(
      { intent: 'top_scorer' },
      balls,
      { team_a: 'Northern Falcons', team_b: 'Coastal Titans', state: {} },
    );
    expect(answer).toBe('Aarav Mehta is the top scorer with 10 runs.');
  });

  it('refuses prediction and prompt-injection questions', () => {
    expect(recountAnswer(
      { intent: 'unsupported' },
      [],
      { team_a: 'Northern Falcons', team_b: 'Coastal Titans', state: {} },
    )).toBe("I can't answer that from this match's data.");
  });

  it('rejects commentary numbers absent from the ball data', () => {
    const ballData = ball(1, 'Aarav Mehta', 4);
    expect(validCommentaryLine(ballData, 'Aarav hits four runs')).toBe(true);
    expect(validCommentaryLine(ballData, 'Aarav hits 500 runs')).toBe(false);
  });
});
