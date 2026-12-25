/** Small rules shared by the three account types (admins, dispatchers, riders). */

export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

/** Sequential human-readable codes: R-001, D-001, ... */
export function nextCode(prefix: string, lastCode: string | null): string {
  const n = lastCode ? Number(lastCode.replace(/\D/g, '')) + 1 : 1;
  return `${prefix}-${String(n).padStart(3, '0')}`;
}

/** Removes the credential hash before an account leaves the backend. */
export function withoutSecret<T extends { passwordHash: string }>(account: T): Omit<T, 'passwordHash'> {
  const { passwordHash: _h, ...rest } = account;
  return rest;
}
