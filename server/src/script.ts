import { canBowl, type Delivery, type ExtraType, type MatchState, type SimState, type WicketKind } from '@krikbuzz/shared';

export const TEAMS: Record<string, string[]> = {
  'Northern Falcons': [
    'Aarav Mehta', 'Rohan Vale', 'Dev Kiran', 'Kabir Sen', 'Ishaan Rao',
    'Nikhil Bose', 'Samir Dutt', 'Taran Gill', 'Omkar Pai', 'Rehan Khan', 'Yash Nair',
  ],
  'Coastal Titans': [
    'Vikram Shore', 'Aditya Reef', 'Kunal Marlow', 'Sahil Vora', 'Arjun Tide',
    'Nirav Cole', 'Rahul Bay', 'Kiran Frost', 'Varun Hale', 'Dhruv Sand', 'Aman Crest',
  ],
};

export const TEAM_NAMES = Object.keys(TEAMS);

interface GameScript {
  seed: number;
  normal: number;
  wide: number;
  noball: number;
  bye: number;
  legbye: number;
  boundary: number;
  wicket: number;
}

export const SCRIPTS: GameScript[] = [
  { seed: 0x1a2b3c4d, normal: 0.79, wide: 0.845, noball: 0.89, bye: 0.915, legbye: 0.94, boundary: 0.12, wicket: 0.045 },
  { seed: 0x5e6f7a8b, normal: 0.815, wide: 0.86, noball: 0.90, bye: 0.92, legbye: 0.945, boundary: 0.20, wicket: 0.035 },
  { seed: 0x9c0d1e2f, normal: 0.77, wide: 0.825, noball: 0.875, bye: 0.905, legbye: 0.935, boundary: 0.08, wicket: 0.065 },
  { seed: 0x3f4a5b6c, normal: 0.785, wide: 0.84, noball: 0.885, bye: 0.915, legbye: 0.94, boundary: 0.15, wicket: 0.05 },
];

export function initialSim(scriptIndex = 0): SimState {
  const index = ((scriptIndex % SCRIPTS.length) + SCRIPTS.length) % SCRIPTS.length;
  return { scriptIndex: index, rngState: SCRIPTS[index].seed, gameNo: 0 };
}

export function nextGameSim(state: SimState): SimState {
  const scriptIndex = (state.scriptIndex + 1) % SCRIPTS.length;
  return { scriptIndex, rngState: SCRIPTS[scriptIndex].seed, gameNo: state.gameNo + 1 };
}

export function battingOrderFor(team: string): string[] {
  const order = TEAMS[team];
  if (!order) {
    throw new Error(`Unknown team: ${team}`);
  }
  return [...order];
}

function nextRng(seed: number): [number, number] {
  const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return [next / 0x100000000, next];
}

function pickBatRuns(r: number, boundary: number): number {
  if (r < 0.28) return 0;
  if (r < 0.66) return 1;
  if (r < 0.80) return 2;
  if (r < 0.84) return 3;
  if (r < 0.84 + boundary * 0.7) return 4;
  return 6;
}

export interface GeneratedDelivery {
  delivery: Delivery;
  commentary: string;
  sim: SimState;
}

export function generateDelivery(state: MatchState): GeneratedDelivery {
  const sim = state.sim ?? initialSim();
  const script = SCRIPTS[sim.scriptIndex % SCRIPTS.length];
  let seed = sim.rngState;
  const roll = (): number => {
    const [value, next] = nextRng(seed);
    seed = next;
    return value;
  };

  const bowlerOrder = battingOrderFor(state.bowlingTeam).slice(6, 11);
  const availableBowlers = bowlerOrder.filter((b) => canBowl(state, b));
  const bowler = state.legalBalls % 6 === 0
    ? availableBowlers[Math.floor(roll() * availableBowlers.length)]
    : undefined;

  const r = roll();
  let bat = 0;
  let extras = 0;
  let extraType: ExtraType = null;
  let wicket: Delivery['wicket'] = null;

  if (r < script.normal) {
    bat = pickBatRuns(roll(), script.boundary);
  } else if (r < script.wide) {
    extraType = 'wide';
    extras = 1 + (roll() < 0.25 ? 1 : 0);
  } else if (r < script.noball) {
    extraType = 'noball';
    bat = [0, 1, 2, 4][Math.floor(roll() * 4)];
    extras = 1 + (roll() < 0.2 ? 1 : 0);
  } else if (r < script.bye) {
    extraType = 'bye';
    extras = 1 + (roll() < 0.3 ? 1 : 0);
  } else if (r < script.legbye) {
    extraType = 'legbye';
    extras = 1 + (roll() < 0.3 ? 1 : 0);
  } else if (roll() < script.wicket / (1 - script.legbye)) {
    if (roll() < 0.25) {
      extraType = roll() < 0.5 ? 'wide' : 'noball';
      extras = 1;
      bat = 0;
      wicket = { kind: 'runout', player: roll() < 0.5 ? state.striker : state.nonStriker };
    } else if (roll() < 0.3) {
      wicket = { kind: 'runout', player: roll() < 0.5 ? state.striker : state.nonStriker };
    } else {
      const kinds: WicketKind[] = ['bowled', 'caught', 'lbw', 'stumped'];
      wicket = { kind: kinds[Math.floor(roll() * kinds.length)], player: state.striker };
    }
  } else {
    bat = pickBatRuns(roll(), script.boundary);
  }

  const legal = extraType !== 'wide' && extraType !== 'noball';
  const delivery: Delivery = {
    runs: { bat, extras },
    extraType,
    wicket,
    legal,
    bowler,
  };

  let commentary: string;
  if (wicket) {
    commentary = `OUT! ${wicket.player} ${wicket.kind === 'runout' ? 'run out' : wicket.kind}`;
  } else if (extraType === 'wide' || extraType === 'noball') {
    commentary = `${extraType === 'wide' ? 'Wide' : 'No-ball'}, ${bat + extras} runs`;
  } else if (extraType === 'bye' || extraType === 'legbye') {
    commentary = `${extraType}, ${extras} runs`;
  } else if (bat === 0) {
    commentary = 'Dot ball';
  } else if (bat === 4) {
    commentary = 'FOUR!';
  } else if (bat === 6) {
    commentary = 'SIX!';
  } else {
    commentary = `${bat} ${bat === 1 ? 'run' : 'runs'}`;
  }

  return { delivery, commentary, sim: { ...sim, rngState: seed } };
}
