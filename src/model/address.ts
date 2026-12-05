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
  return pattern.replace(/\{(\w+)(?::(\d+))?\}/g, (whole, token: string, w?: string) => {
    const width = w ? +w : undefined;
    switch (token) {
      case 'aisle': return pad(parts.aisle, width);
      case 'bay': return pad(parts.bay, width);
      case 'level': return pad(parts.level, width);
      case 'position': return pad(parts.position, width);
      case 'levelLetter': return letters(parts.level);
      case 'positionLetter': return letters(parts.position);
      case 'run': return pad(parts.run, width);
      default: return whole;
    }
  });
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
