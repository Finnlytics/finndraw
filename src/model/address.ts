/** The values a bin address pattern can use. */
export interface AddressParts {
  aisle: string;
  bay: number;
  level: number;
  position: number;
  run: string;
}

export const ADDRESS_TOKENS = ['aisle', 'bay', 'level', 'position', 'levelLetter', 'positionLetter', 'run'] as const;

/** 1 → A, 26 → Z, 27 → AA. */
export function letters(n: number): string {
  let s = '';
  let v = Math.max(1, Math.floor(n));
  while (v > 0) {
    const r = (v - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    v = Math.floor((v - 1) / 26);
  }
  return s;
}

const pad = (v: string | number, width?: number) => (width ? String(v).padStart(width, '0') : String(v));

/**
 * Fill in an address pattern. `{bay:3}` pads the bay to three digits. An unknown token is left
 * as it is, so a typo shows up in the address rather than vanishing.
 */
export function formatAddress(pattern: string, parts: AddressParts): string {
  return addressFormatter(pattern)(parts);
}

/**
 * formatAddress with the pattern read once, for the thousands of bins in a big site: the pattern
 * is split into its literal text and its tokens, and each address joins them.
 */
export function addressFormatter(pattern: string): (parts: AddressParts) => string {
  const pieces: ((p: AddressParts) => string)[] = [];
  let last = 0;
  for (const m of pattern.matchAll(/\{(\w+)(?::(\d+))?\}/g)) {
    const text = pattern.slice(last, m.index);
    if (text) pieces.push(() => text);
    last = m.index! + m[0].length;
    const [whole, token, w] = m;
    const width = w ? +w : undefined;
    switch (token) {
      case 'aisle': pieces.push((p) => pad(p.aisle, width)); break;
      case 'bay': pieces.push((p) => pad(p.bay, width)); break;
      case 'level': pieces.push((p) => pad(p.level, width)); break;
      case 'position': pieces.push((p) => pad(p.position, width)); break;
      case 'levelLetter': pieces.push((p) => letters(p.level)); break;
      case 'positionLetter': pieces.push((p) => letters(p.position)); break;
      case 'run': pieces.push((p) => pad(p.run, width)); break;
      default: pieces.push(() => whole);
    }
  }
  const tail = pattern.slice(last);
  if (tail) pieces.push(() => tail);
  return (parts) => {
    let s = '';
    for (const f of pieces) s += f(parts);
    return s;
  };
}

/** Problems with a pattern: unknown tokens, or no way to tell bins apart. */
export function checkPattern(pattern: string): string[] {
  const problems: string[] = [];
  const used = [...pattern.matchAll(/\{(\w+)(?::\d+)?\}/g)].map((m) => m[1]);
  for (const t of used) {
    if (!(ADDRESS_TOKENS as readonly string[]).includes(t)) problems.push(`Unknown token {${t}} in the address pattern`);
  }
  const has = (...ts: string[]) => ts.some((t) => used.includes(t));
  if (!has('bay')) problems.push('The address pattern needs {bay}');
  if (!has('level', 'levelLetter')) problems.push('The address pattern needs {level} or {levelLetter}');
  return problems;
}
