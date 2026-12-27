import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { BallData } from '@krikbuzz/shared';
import { requireAuth } from '../auth.js';
import { pool } from '../db.js';
import { llm, type LlmClient } from '../llm.js';
import { createSlidingLimiter } from '../rateLimit.js';
import { TEAMS } from '../script.js';

const askBody = z.object({ question: z.string().trim().min(1).max(200) });
const idParam = z.object({ id: z.string().min(1).max(100) });

const intents = [
  'score', 'top_scorer', 'player_runs', 'player_balls', 'strike_rate',
  'top_wicket_taker', 'bowler_figures', 'run_rate', 'required_rate',
  'boundaries', 'last_over', 'partnership', 'extras', 'unsupported',
] as const;

const intentSchema = z.object({
  intent: z.enum(intents),
  player: z.string().min(1).max(80).optional(),
  team: z.string().min(1).max(80).optional(),
  innings: z.number().int().min(1).max(2).optional(),
}).strict();

export type AskIntent = z.infer<typeof intentSchema>;

const fallbackAnswer = "I can't answer that from this match's data.";

function allPlayers(): string[] {
  return [...new Set(Object.values(TEAMS).flat())];
}

export function matchPlayerName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const target = value.trim().toLowerCase();
  return allPlayers().find((name) => name.toLowerCase() === target);
}

function keywordIntent(question: string): AskIntent {
  const q = question.toLowerCase();
  if (/ignore|500|will win|predict.*win|winner/.test(q)) return { intent: 'unsupported' };

  const player = allPlayers().find((name) => q.includes(name.toLowerCase()));
  if (/top.*scorer|highest.*score|most.*runs/.test(q)) return { intent: 'top_scorer' };
  if (/top.*wicket|most.*wicket/.test(q)) return { intent: 'top_wicket_taker' };
  if (/required.*rate/.test(q)) return { intent: 'required_rate' };
  if (/run.*rate|current.*rate/.test(q) && !/required/.test(q)) return { intent: 'run_rate' };
  if (/boundary|fours|sixes|4s|6s/.test(q)) return { intent: 'boundaries' };
  if (/last over|previous over/.test(q)) return { intent: 'last_over' };
  if (/partnership/.test(q)) return { intent: 'partnership' };
  if (/extra/.test(q)) return { intent: 'extras' };
  if (/strike rate/.test(q) && player) return { intent: 'strike_rate', player };
  if (/figure|bowling|bowler/.test(q) && player) return { intent: 'bowler_figures', player };
  if (/ball(s)? faced|how many balls/.test(q) && player) return { intent: 'player_balls', player };
  if (/score|runs/.test(q) && player) return { intent: 'player_runs', player };
  if (/score|what.*runs|how many runs/.test(q)) return { intent: 'score' };
  return { intent: 'unsupported' };
}

async function mapIntent(question: string, client: LlmClient): Promise<AskIntent> {
  try {
    const mapped = await client(
      [
        {
          role: 'system',
          content: `Map the question to one JSON object. Fixed intents: ${intents.join(', ')}. Use exact squad player names where possible. Return only JSON with intent and optional player, team, innings. Never calculate or write a number.`,
        },
        { role: 'user', content: `Question: ${question}` },
      ],
      { json: true, timeoutMs: 2500, priority: 'ask' },
    );
    const parsed = intentSchema.safeParse(mapped);
    if (!parsed.success) return { intent: 'unsupported' };
    return parsed.data;
  } catch {
    return keywordIntent(question);
  }
}

interface MatchRow {
  team_a: string;
  team_b: string;
  state: unknown;
}

function scopeBalls(balls: BallData[], innings?: number): BallData[] {
  if (!innings) return balls;
  return balls.filter((ball) => ball.innings === innings);
}

function sumRuns(balls: BallData[]): number {
  return balls.reduce((sum, ball) => sum + ball.runs.bat + ball.runs.extras, 0);
}

export function recountAnswer(
  intent: AskIntent,
  balls: BallData[],
  match: MatchRow,
): string {
  if (intent.intent === 'unsupported') return fallbackAnswer;
  const scoped = scopeBalls(balls, intent.innings);
  if (scoped.length === 0) return fallbackAnswer;
  const player = matchPlayerName(intent.player);
  if (intent.player && !player) return fallbackAnswer;

  switch (intent.intent) {
    case 'score': {
      const runs = sumRuns(scoped);
      const wickets = scoped.filter((ball) => ball.wicket).length;
      const legal = scoped.filter((ball) => ball.legal).length;
      const state = match.state as { battingTeam?: string } | null;
      const team = state?.battingTeam ?? match.team_a;
      return `${team}: ${runs}/${wickets} in ${Math.floor(legal / 6)}.${legal % 6} overs.`;
    }
    case 'top_scorer': {
      const totals = new Map<string, number>();
      for (const ball of scoped) {
        totals.set(ball.batter, (totals.get(ball.batter) ?? 0) + ball.runs.bat);
      }
      const top = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      return top ? `${top[0]} is the top scorer with ${top[1]} runs.` : fallbackAnswer;
    }
    case 'player_runs': {
      if (!player) return fallbackAnswer;
      const runs = scoped.filter((ball) => ball.batter === player)
        .reduce((sum, ball) => sum + ball.runs.bat, 0);
      return `${player} has ${runs} runs.`;
    }
    case 'player_balls': {
      if (!player) return fallbackAnswer;
      const faced = scoped.filter((ball) => ball.batter === player && ball.legal).length;
      return `${player} has faced ${faced} balls.`;
    }
    case 'strike_rate': {
      if (!player) return fallbackAnswer;
      const playerBalls = scoped.filter((ball) => ball.batter === player && ball.legal);
      if (playerBalls.length === 0) return fallbackAnswer;
      const runs = playerBalls.reduce((sum, ball) => sum + ball.runs.bat, 0);
      const rate = (runs * 100) / playerBalls.length;
      return `${player}'s strike rate is ${rate.toFixed(2)}.`;
    }
    case 'top_wicket_taker': {
      const totals = new Map<string, number>();
      for (const ball of scoped) {
        if (ball.wicket && ball.wicket.kind !== 'runout') {
          totals.set(ball.bowler, (totals.get(ball.bowler) ?? 0) + 1);
        }
      }
      const top = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      return top ? `${top[0]} is the top wicket taker with ${top[1]} wickets.` : fallbackAnswer;
    }
    case 'bowler_figures': {
      if (!player) return fallbackAnswer;
      const balls = scoped.filter((ball) => ball.bowler === player);
      if (balls.length === 0) return fallbackAnswer;
      const runs = balls.reduce((sum, ball) => sum + ball.runs.bat + ball.runs.extras, 0);
      const wickets = balls.filter((ball) => ball.wicket && ball.wicket.kind !== 'runout').length;
      const legal = balls.filter((ball) => ball.legal).length;
      return `${player}: ${wickets}/${runs} from ${Math.floor(legal / 6)}.${legal % 6} overs.`;
    }
    case 'run_rate': {
      const runs = sumRuns(scoped);
      const legal = scoped.filter((ball) => ball.legal).length;
      if (legal === 0) return fallbackAnswer;
      return `The current run rate is ${(runs * 6 / legal).toFixed(2)}.`;
    }
    case 'required_rate': {
      const state = match.state as { target?: number | null; runs?: number; legalBalls?: number } | null;
      if (!state || typeof state.target !== 'number' || typeof state.runs !== 'number' || typeof state.legalBalls !== 'number') {
        return fallbackAnswer;
      }
      const remainingRuns = state.target - state.runs;
      const remainingBalls = Math.max(0, 120 - state.legalBalls);
      if (remainingRuns <= 0) return 'The target has been reached.';
      if (remainingBalls === 0) return fallbackAnswer;
      return `The required run rate is ${(remainingRuns * 6 / remainingBalls).toFixed(2)}.`;
    }
    case 'boundaries': {
      const fours = scoped.filter((ball) => ball.runs.bat === 4).length;
      const sixes = scoped.filter((ball) => ball.runs.bat === 6).length;
      return `${fours} fours and ${sixes} sixes.`;
    }
    case 'last_over': {
      const latest = scoped.at(-1);
      if (!latest) return fallbackAnswer;
      const overBalls = scoped.filter((ball) => ball.innings === latest.innings && ball.over === latest.over);
      const runs = sumRuns(overBalls);
      return `The last over yielded ${runs} runs.`;
    }
    case 'partnership': {
      const latest = scoped.at(-1);
      if (!latest) return fallbackAnswer;
      let runs = 0;
      let started = false;
      for (let i = scoped.length - 1; i >= 0; i -= 1) {
        if (started && scoped[i].batter !== latest.batter && scoped[i].batter !== latest.nonStriker) break;
        started = true;
        runs += scoped[i].runs.bat + scoped[i].runs.extras;
        if (scoped[i].wicket) break;
      }
      return `The current partnership is ${runs} runs.`;
    }
    case 'extras': {
      const extras = scoped.reduce((sum, ball) => sum + ball.runs.extras, 0);
      return `There are ${extras} extras.`;
    }
  }
}

const askLimiter = createSlidingLimiter({
  limit: 10,
  windowMs: 60_000,
  key: (req) => req.user!.id,
  code: 'RATE_LIMITED',
  message: 'Too many questions',
});

export function createAskRouter(client: LlmClient = llm): Router {
  const router = Router();
  router.post('/matches/:id/ask', requireAuth, askLimiter as RequestHandler, async (req, res, next) => {
    try {
      const { id } = idParam.parse(req.params);
      const { question } = askBody.parse(req.body);
      const { rows: matchRows } = await pool.query<MatchRow>(
        'SELECT team_a, team_b, state FROM matches WHERE id = $1',
        [id],
      );
      if (matchRows.length === 0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
        return;
      }
      const { rows } = await pool.query<{ data: BallData }>(
        'SELECT data FROM balls WHERE match_id = $1 ORDER BY seq ASC',
        [id],
      );
      const mapped = await mapIntent(question, client);
      if (mapped.player) mapped.player = matchPlayerName(mapped.player) ?? mapped.player;
      const answer = recountAnswer(mapped, rows.map((row) => row.data), matchRows[0]);
      res.json({ answer });
    } catch (err) {
      next(err);
    }
  });
  return router;
}
