import { describe, expect, it } from 'vitest';
import type { BallData } from '@krikbuzz/shared';
import { findPlayerInQuestion, matchPlayerName } from './playerMatch.js';
import { recountAnswer } from './routes/ask.js';

const match = { team_a: 'Northern Falcons', team_b: 'Coastal Titans', state: {} };
const ball: BallData = {
  type: 'ball',
  seq: 1,
  matchId: 'test',
  innings: 1,
  over: 1,
  ball: 1,
  batter: 'Aarav Mehta',
  nonStriker: 'Rohan Vale',
  bowler: 'Vikram Shore',
  runs: { bat: 4, extras: 0 },
  extraType: null,
  wicket: null,
  legal: true,
  score: { runs: 4, wickets: 0, overs: '0.1', runRate: 24, target: null },
  commentary: '',
};

describe('tolerant player-name matching', () => {
  it('accepts exact, case, punctuation and possessive variants', () => {
    expect(matchPlayerName('Aarav Mehta')).toBe('Aarav Mehta');
    expect(matchPlayerName('  AARAV   mehta  ')).toBe('Aarav Mehta');
    expect(matchPlayerName('aarav-mehta')).toBe('Aarav Mehta');
    expect(matchPlayerName("Aarav Mehta's")).toBe('Aarav Mehta');
    expect(matchPlayerName('Mehta Aarav')).toBe('Aarav Mehta');
    expect(matchPlayerName('Aarav Metha')).toBe('Aarav Mehta');
    expect(matchPlayerName('Arav Mehta')).toBe('Aarav Mehta');
  });

  it('accepts unique first or last names and short unambiguous prefixes', () => {
    expect(matchPlayerName('Aarav')).toBe('Aarav Mehta');
    expect(matchPlayerName('Mehta')).toBe('Aarav Mehta');
    expect(matchPlayerName('aar')).toBe('Aarav Mehta');
    expect(matchPlayerName('a mehta')).toBe('Aarav Mehta');
  });

  it('refuses ambiguous names and unknown names instead of guessing', () => {
    expect(matchPlayerName('Kiran')).toBeUndefined();
    expect(matchPlayerName('kir')).toBeUndefined();
    expect(matchPlayerName('Kiran F')).toBe('Kiran Frost');
    expect(matchPlayerName('Dev Kiran')).toBe('Dev Kiran');
    expect(matchPlayerName('Kiran Frost')).toBe('Kiran Frost');
    expect(matchPlayerName('de')).toBeUndefined();
    expect(matchPlayerName('Somebody Unknown')).toBeUndefined();
    expect(matchPlayerName('')).toBeUndefined();
  });

  it('finds a unique player in a question and refuses ambiguous mentions', () => {
    expect(findPlayerInQuestion('How many runs did aarav mehta score?')).toBe('Aarav Mehta');
    expect(findPlayerInQuestion("What is Aarav's strike rate?")).toBe('Aarav Mehta');
    expect(findPlayerInQuestion('Bowling figures for Kiran Frost')).toBe('Kiran Frost');
    expect(findPlayerInQuestion("What is Kiran's strike rate?")).toBeUndefined();
    expect(findPlayerInQuestion('Compare Aarav Mehta and Rohan Vale')).toBeUndefined();
    expect(findPlayerInQuestion('Who is the top scorer?')).toBeUndefined();
  });

  it('falls back to the refusal answer for unresolved or ambiguous players', () => {
    expect(recountAnswer({ intent: 'player_runs', player: 'Kiran' }, [ball], match))
      .toBe("I can't answer that from this match's data.");
    expect(recountAnswer({ intent: 'player_runs', player: 'Aarav' }, [ball], match))
      .toBe('Aarav Mehta has 4 runs.');
  });
});
