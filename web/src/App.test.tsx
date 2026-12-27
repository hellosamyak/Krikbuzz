import { apply, createBallData, createInitialState } from '@krikbuzz/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BallFeed,
  InningsSummary,
  MatchDetails,
  OverStrip,
  Scoreboard,
  formatBallPosition,
} from './App';
import { advanceMatchState } from './useMatchSocket';

const battingOrder = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11'];

describe('live match display', () => {
  it('formats displayed ball positions with a zero-based over label', () => {
    const state = createInitialState({
      matchId: 'demo',
      innings: 1,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      battingOrder,
    });
    const delivery = {
      runs: { bat: 0, extras: 0 },
      extraType: null,
      wicket: null,
      legal: true,
      bowler: 'B1',
    } as const;
    const ball = createBallData(state, apply(state, delivery), delivery, {
      seq: 1,
      commentary: 'dot ball',
    });
    const markup = renderToStaticMarkup(
      <BallFeed balls={[ball, { ...ball, seq: 2, over: 2 }]} />,
    );
    const scoreboard = renderToStaticMarkup(
      <Scoreboard state={state} balls={[ball]} teamA="Team A" teamB="Team B" />,
    );
    const overStrip = renderToStaticMarkup(<OverStrip state={state} balls={[ball]} />);

    expect(markup).toContain('<span class="feed-over">0.1</span>');
    expect(markup).toContain('<span class="feed-over">1.1</span>');
    expect(overStrip).toContain('aria-label="Dot ball, 0.1"');
    expect(scoreboard).toContain('aria-label="over 1: 0 runs"');
    expect(scoreboard).toContain('class="score-run-tile"');
    expect(scoreboard).not.toContain('Target');
    expect(formatBallPosition({ over: 2, ball: 1 })).toBe('1.1');
    expect(ball.over).toBe(1);
  });

  it('keeps illegal deliveries as extra over-strip squares without consuming legal slots', () => {
    const state = createInitialState({
      matchId: 'demo',
      innings: 1,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      battingOrder,
    });
    const wide = {
      runs: { bat: 0, extras: 1 },
      extraType: 'wide',
      wicket: null,
      legal: false,
      bowler: 'B1',
    } as const;
    const ball = createBallData(state, apply(state, wide), wide, {
      seq: 1,
      commentary: 'wide',
    });
    const markup = renderToStaticMarkup(<OverStrip state={state} balls={[ball]} />);

    expect(markup).toContain('class="over-ball runs extra"');
    expect(markup.match(/aria-label="Legal ball remaining"/g)).toHaveLength(6);
  });

  it('shows the incoming batter and current strike after a wicket', () => {
    const before = createInitialState({
      matchId: 'demo',
      innings: 1,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      battingOrder,
    });
    const delivery = {
      runs: { bat: 0, extras: 0 },
      extraType: null,
      wicket: { kind: 'bowled', player: 'A1' },
      legal: true,
      bowler: 'B1',
    } as const;
    const after = advanceMatchState(before, createBallData(
      before,
      apply(before, delivery),
      delivery,
      { seq: 1, commentary: 'wicket' },
    ));
    const markup = renderToStaticMarkup(
      <MatchDetails state={after} />,
    );

    expect(after.striker).toBe('A3');
    expect(after.nonStriker).toBe('A2');
    expect(markup).toContain('A3');
    expect(markup).toContain('A2');
    expect(markup).not.toContain('A1');
  });

  it('labels the innings by odd/even innings number', () => {
    const firstInnings = createInitialState({
      matchId: 'demo',
      innings: 1,
      battingTeam: 'Team A',
      bowlingTeam: 'Team B',
      battingOrder,
    });
    const secondInnings = {
      ...firstInnings,
      innings: 2,
      battingTeam: 'Team B',
    };

    expect(renderToStaticMarkup(
      <Scoreboard state={firstInnings} balls={[]} teamA="Team A" teamB="Team B" />,
    )).toContain('1st innings');
    const secondInningsMarkup = renderToStaticMarkup(
      <Scoreboard state={secondInnings} balls={[]} teamA="Team A" teamB="Team B" />,
    );
    expect(secondInningsMarkup).toContain('2nd innings');
    expect(secondInningsMarkup).toContain('Chase target unavailable');
    const thirdInnings = { ...firstInnings, innings: 3 };
    const thirdInningsMarkup = renderToStaticMarkup(
      <Scoreboard state={thirdInnings} balls={[]} teamA="Team A" teamB="Team B" />,
    );
    expect(thirdInningsMarkup).toContain('Batting first');
    expect(thirdInningsMarkup).not.toContain('Chase target unavailable');
  });

  it('renders innings summary highlights in Live', () => {
    const markup = renderToStaticMarkup(
      <InningsSummary summaries={[{
        type: 'innings_summary',
        innings: 1,
        highlights: ['Innings 1: 148/6 in 20.0 overs.', 'Aarav Mehta top-scored with 48 runs.', 'Vikram Shore took 3 wickets.'],
        source: 'ai',
      }]} />,
    );

    expect(markup).toContain('1st innings summary');
    expect(markup).toContain('Innings 1: 148/6 in 20.0 overs.');
    expect(markup).toContain('Aarav Mehta top-scored with 48 runs.');
    expect(markup).toContain('Vikram Shore took 3 wickets.');
    expect(markup).toContain('>AI<');
    expect(renderToStaticMarkup(<InningsSummary summaries={[]} />)).toBe('');
  });
});
