import { createInitialState } from '@krikbuzz/shared';
import type { MatchState } from '@krikbuzz/shared';
import { battingOrderFor, initialSim } from './script.js';

export interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: string;
  source: string;
  last_seq: string;
  state: unknown;
}

export function currentState(
  row: Pick<MatchRow, 'id' | 'team_a' | 'team_b' | 'state'>,
  withSim = false,
): MatchState {
  const raw = row.state as Partial<MatchState> | null;
  if (raw && typeof raw === 'object' && raw.status && Array.isArray(raw.battingOrder)) {
    return raw as MatchState;
  }
  return createInitialState({
    matchId: row.id,
    innings: 1,
    battingTeam: row.team_a,
    bowlingTeam: row.team_b,
    battingOrder: battingOrderFor(row.team_a),
    ...(withSim ? { sim: initialSim() } : {}),
  });
}
