const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen', 'twenty',
];

const NUMBER_WORD_SET = new Set(NUMBER_WORDS);

export function allowedNumbers(values: Array<number | string>): Set<string> {
  const allowed = new Set<string>();
  for (const value of values) {
    const text = String(value);
    allowed.add(text);
    if (text.includes('.')) allowed.add(text.split('.')[0]);
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < NUMBER_WORDS.length) {
      allowed.add(NUMBER_WORDS[value]);
    }
  }
  return allowed;
}

export function validNumbers(line: string, allowed: Set<string>, maxWords = 20): boolean {
  if (line.split(/\s+/).filter(Boolean).length > maxWords) return false;
  const digitTokens = line.match(/\d+(?:\.\d+)?/g) ?? [];
  if (digitTokens.some((token) => !allowed.has(token))) return false;
  const words = line.toLowerCase().match(/[a-z]+/g) ?? [];
  return !words.some((word) => NUMBER_WORD_SET.has(word) && !allowed.has(word));
}

export function numericTokens(text: string): Array<number | string> {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).flatMap((token) => {
    const value = Number(token);
    return Number.isInteger(value) ? [token, value] : [token];
  });
}
