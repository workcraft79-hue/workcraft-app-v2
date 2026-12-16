/**
 * Stylist names are compared exactly (ignoring case and extra spaces).
 * A first-word match used to make "Tariq Mehmood" block "Bilal Tariq".
 */
export function normalizeStylistName(name: string): string {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function sameStylist(a: string, b: string): boolean {
  const x = normalizeStylistName(a);
  const y = normalizeStylistName(b);
  return x.length > 0 && x === y;
}
