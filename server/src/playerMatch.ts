import { TEAMS } from './script.js';

const squadPlayers = [...new Set(Object.values(TEAMS).flat())];
const squadNames = squadPlayers.map((name) => ({ name, tokens: tokenize(name) }));

function tokenize(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Optimal string alignment distance: one substitution, insertion, deletion or adjacent transposition. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const distance = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1) distance[i][0] = i;
  for (let j = 0; j < cols; j += 1) distance[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      distance[i][j] = Math.min(
        distance[i - 1][j] + 1,
        distance[i][j - 1] + 1,
        distance[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        distance[i][j] = Math.min(distance[i][j], distance[i - 2][j - 2] + 1);
      }
    }
  }
  return distance[a.length][b.length] <= 1;
}

function tokenMatches(query: string, candidate: string, allowShort: boolean): boolean {
  if (query === candidate) return true;
  if (query.length === 1) return allowShort && candidate.startsWith(query);
  if (query.length >= 2 && candidate.startsWith(query)) return true;
  return query.length >= 4 && withinOneEdit(query, candidate);
}

/** Every query token matches a distinct token of the squad name; order is ignored. */
function nameMatchesTokens(query: string[], nameTokens: string[]): boolean {
  if (query.length === 0 || query.length > nameTokens.length) return false;
  const used = new Set<number>();
  const allowShort = query.length > 1;
  function assign(index: number): boolean {
    if (index === query.length) return true;
    for (let i = 0; i < nameTokens.length; i += 1) {
      if (used.has(i) || !tokenMatches(query[index], nameTokens[i], allowShort)) continue;
      used.add(i);
      if (assign(index + 1)) return true;
      used.delete(i);
    }
    return false;
  }
  return assign(0);
}

/**
 * Tolerant squad-name lookup. Returns a canonical name only when exactly one
 * player matches; ambiguous or weak matches are refused rather than guessed.
 */
export function matchPlayerName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const query = tokenize(value);
  if (query.length === 0 || query.length > 2) return undefined;
  if (query.length === 1 && query[0].length < 3) return undefined;

  const exact = squadNames.filter(({ tokens }) => (
    tokens.length === query.length
    && nameMatchesTokens(query, tokens)
    && query.every((token) => tokens.includes(token))
  ));
  if (exact.length > 1) return undefined;
  if (exact.length === 1) return exact[0].name;

  const candidates = squadNames.filter(({ tokens }) => nameMatchesTokens(query, tokens));
  return candidates.length === 1 ? candidates[0].name : undefined;
}

/** Finds a player mentioned in a free-text question, refusing ambiguous mentions. */
export function findPlayerInQuestion(question: string): string | undefined {
  const words = tokenize(question);
  for (let size = Math.min(2, words.length); size >= 1; size -= 1) {
    let found: string | undefined;
    for (let i = 0; i <= words.length - size; i += 1) {
      const match = matchPlayerName(words.slice(i, i + size).join(' '));
      if (match && found && found !== match) return undefined;
      if (match) found = match;
    }
    if (found) return found;
  }
  return undefined;
}
