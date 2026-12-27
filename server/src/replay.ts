import { readFile } from 'node:fs/promises';
import { createInitialState, type Delivery, type MatchState } from '@krikbuzz/shared';
import { z } from 'zod';
import { pool } from './db.js';
import type { BallSource } from './writer.js';

export const REPLAY_MATCH_ID = 'replay-1';

const deliverySchema = z.object({
  batter: z.string().min(1),
  non_striker: z.string().min(1),
  bowler: z.string().min(1),
  runs: z.object({
    batter: z.number().int().nonnegative(),
    extras: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  extras: z.record(z.string(), z.number().int().nonnegative()).optional(),
  wickets: z.array(z.object({
    kind: z.string(),
    player_out: z.string().min(1),
  })).max(1).optional(),
});

const cricsheetSchema = z.object({
  info: z.object({
    match_type: z.literal('T20'),
    teams: z.array(z.string().min(1)).length(2),
    players: z.record(z.string(), z.array(z.string().min(1)).min(2)),
    season: z.string().optional(),
    event: z.object({ name: z.string().min(1) }).optional(),
  }),
  innings: z.array(z.object({
    team: z.string().min(1),
    overs: z.array(z.object({
      over: z.number().int().nonnegative(),
      deliveries: z.array(deliverySchema),
    })),
  })).length(2),
});

export interface ReplayInnings {
  team: string;
  battingOrder: string[];
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface ReplayMatch {
  title: string;
  teamA: string;
  teamB: string;
  initialState: MatchState;
  innings: ReplayInnings[];
  deliveryCount: number;
  source: BallSource;
}

function mapExtraType(extras: Record<string, number> | undefined): Delivery['extraType'] {
  const types = Object.entries(extras ?? {}).filter(([, runs]) => runs > 0);
  if (types.length > 1) throw new Error('Replay delivery has unsupported combined extras');
  const type = types[0]?.[0];
  if (type === undefined) return null;
  const supported: Record<string, NonNullable<Delivery['extraType']>> = {
    wides: 'wide',
    noballs: 'noball',
    byes: 'bye',
    legbyes: 'legbye',
  };
  const mapped = supported[type];
  if (!mapped) throw new Error(`Replay delivery has unsupported extra type: ${type}`);
  return mapped;
}

function mapWicket(kind: string): NonNullable<Delivery['wicket']>['kind'] {
  const supported: Record<string, NonNullable<Delivery['wicket']>['kind']> = {
    bowled: 'bowled',
    caught: 'caught',
    'caught and bowled': 'caught',
    lbw: 'lbw',
    'run out': 'runout',
    stumped: 'stumped',
    'hit wicket': 'hitwicket',
  };
  const mapped = supported[kind];
  if (!mapped) throw new Error(`Replay delivery has unsupported wicket type: ${kind}`);
  return mapped;
}

function commentaryFor(
  runs: number,
  wicket: Delivery['wicket'],
  extraType: Delivery['extraType'],
): string {
  if (wicket) return `OUT! ${wicket.player} ${wicket.kind}`;
  if (extraType) return `${extraType}, ${runs} ${runs === 1 ? 'run' : 'runs'}`;
  if (runs === 0) return 'Dot ball';
  if (runs === 4) return 'FOUR!';
  if (runs === 6) return 'SIX!';
  return `${runs} ${runs === 1 ? 'run' : 'runs'}`;
}

export function parseCricsheetReplay(input: unknown): ReplayMatch {
  const parsed = cricsheetSchema.parse(input);
  const [teamA, teamB] = parsed.info.teams;
  if (teamA === teamB || parsed.innings[0].team === parsed.innings[1].team) {
    throw new Error('Replay must contain two teams batting in separate innings');
  }

  const lineups = new Map<string, string[]>();
  const innings: ReplayInnings[] = [];
  const deliveries: Array<{
    delivery: Delivery;
    commentary: string;
    batter: string;
    nonStriker: string;
  }> = [];
  for (const inning of parsed.innings) {
    if (!parsed.info.teams.includes(inning.team)) {
      throw new Error(`Replay innings has unknown team: ${inning.team}`);
    }
    const rawDeliveries = inning.overs.flatMap((over) => over.deliveries);
    if (rawDeliveries.length === 0) throw new Error(`Replay innings for ${inning.team} has no deliveries`);
    const teamPlayers = parsed.info.players[inning.team];
    if (!teamPlayers) throw new Error(`Replay lineup is missing for ${inning.team}`);
    const first = rawDeliveries[0];
    if (first.batter === first.non_striker
      || !teamPlayers.includes(first.batter)
      || !teamPlayers.includes(first.non_striker)) {
      throw new Error(`Replay opening batters are invalid for ${inning.team}`);
    }
    const observedBatters = rawDeliveries.flatMap((delivery) => [delivery.batter, delivery.non_striker]);
    const battingOrder = [
      ...new Set([first.batter, first.non_striker, ...observedBatters]),
      ...teamPlayers.filter((player) => !observedBatters.includes(player)),
    ].filter((player) => teamPlayers.includes(player));
    lineups.set(inning.team, battingOrder);

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    for (const raw of rawDeliveries) {
      const extraType = mapExtraType(raw.extras);
      if (raw.runs.total !== raw.runs.batter + raw.runs.extras) {
        throw new Error('Replay delivery runs do not match its total');
      }
      const rawWicket = raw.wickets?.[0];
      const wicket = rawWicket
        ? { kind: mapWicket(rawWicket.kind), player: rawWicket.player_out }
        : null;
      const delivery: Delivery = {
        runs: { bat: raw.runs.batter, extras: raw.runs.extras },
        extraType,
        wicket,
        legal: extraType !== 'wide' && extraType !== 'noball',
        bowler: raw.bowler,
      };
      deliveries.push({
        delivery,
        commentary: commentaryFor(raw.runs.total, wicket, extraType),
        batter: raw.batter,
        nonStriker: raw.non_striker,
      });
      runs += raw.runs.total;
      wickets += wicket ? 1 : 0;
      legalBalls += delivery.legal ? 1 : 0;
    }
    innings.push({ team: inning.team, battingOrder, runs, wickets, legalBalls });
  }

  const firstInnings = innings[0];
  const bowlingTeam = parsed.info.teams.find((team) => team !== firstInnings.team);
  if (!bowlingTeam) throw new Error('Replay bowling team is missing');
  const title = `${teamA} vs ${teamB}${parsed.info.season ? ` · ${parsed.info.season}` : ''}`;
  const initialState = createInitialState({
    matchId: REPLAY_MATCH_ID,
    innings: 1,
    battingTeam: firstInnings.team,
    bowlingTeam,
    battingOrder: firstInnings.battingOrder,
  });

  const source: BallSource = {
    deliveryFor: (seq) => deliveries[seq - 1] ?? null,
    battingOrderFor: (team) => {
      const battingOrder = lineups.get(team);
      if (!battingOrder) throw new Error(`Replay lineup is missing for ${team}`);
      return [...battingOrder];
    },
  };

  return { title, teamA, teamB, initialState, innings, deliveryCount: deliveries.length, source };
}

export async function loadCricsheetReplay(): Promise<ReplayMatch> {
  const data = await readFile(new URL('../data/replay-1.json', import.meta.url), 'utf8');
  return parseCricsheetReplay(JSON.parse(data) as unknown);
}

export async function registerReplayMatch(replay: ReplayMatch): Promise<void> {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, source, last_seq, state)
     VALUES ($1, $2, $3, $4, 'live', 'replay', 0, $5)
     ON CONFLICT (id) DO NOTHING`,
    [
      REPLAY_MATCH_ID,
      replay.title,
      replay.teamA,
      replay.teamB,
      JSON.stringify(replay.initialState),
    ],
  );
}
