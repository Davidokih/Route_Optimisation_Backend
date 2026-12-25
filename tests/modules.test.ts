import { describe, expect, it } from 'vitest';

import { buildBenchmarkLog } from '../src/modules/benchmarks';
import { DEFAULT_CONFIG } from '../src/modules/settings';
import { validateConfig } from '../src/modules/settings/domain/system-config';
import { advanceOdometer } from '../src/modules/tracking';
import { canManageAdmins, isSelfLockout, wouldRemoveLastSuperAdmin } from '../src/modules/admins';
import { nextCode } from '../src/shared/domain/account';

describe('module business rules', () => {
  it('settings: OR-Tools search budget must fit inside the solver timeout', () => {
    expect(validateConfig(DEFAULT_CONFIG)).toBeNull();
    expect(validateConfig({ ...DEFAULT_CONFIG, solverTimeLimitMs: 2500 })).toMatch(/solverTimeLimitMs/);
  });

  it('admins: cannot deactivate or demote themselves', () => {
    expect(isSelfLockout('a', 'a', { active: false })).toBe(true);
    expect(isSelfLockout('a', 'a', { isSuperAdmin: false })).toBe(true);
    expect(isSelfLockout('a', 'b', { active: false })).toBe(false);
    expect(isSelfLockout('a', 'a', { isSuperAdmin: true })).toBe(false);
  });

  it('admins: only super admins manage admins, and the last super admin is protected', () => {
    expect(canManageAdmins({ sub: 'x', isSuperAdmin: true })).toBe(true);
    expect(canManageAdmins({ sub: 'x' })).toBe(false);
    const lastSuper = { isSuperAdmin: true, active: true };
    expect(wouldRemoveLastSuperAdmin(lastSuper, 'delete', 1)).toBe(true);
    expect(wouldRemoveLastSuperAdmin(lastSuper, { isSuperAdmin: false }, 1)).toBe(true);
    expect(wouldRemoveLastSuperAdmin(lastSuper, { active: false }, 2)).toBe(false);
    expect(wouldRemoveLastSuperAdmin({ isSuperAdmin: false, active: true }, 'delete', 1)).toBe(false);
  });

  it('accounts: sequential rider / dispatcher codes', () => {
    expect(nextCode('R', null)).toBe('R-001');
    expect(nextCode('R', 'R-049')).toBe('R-050');
    expect(nextCode('D', 'D-009')).toBe('D-010');
  });

  it('tracking: odometer ignores implausible GPS jumps', () => {
    const yaba = { lat: 6.5095, lng: 3.3711 };
    const step = advanceOdometer({ location: yaba, odometerM: 100 }, { lat: 6.5105, lng: 3.3711 });
    expect(step).toBeGreaterThan(200);
    expect(advanceOdometer({ location: yaba, odometerM: 100 }, { lat: 6.6018, lng: 3.3515 })).toBe(100);
    expect(advanceOdometer(null, yaba)).toBe(0);
  });

  it('benchmarks: builds a Benchmark_Log row from a metrics window', () => {
    const log = buildBenchmarkLog({
      runId: 'x', strategy: 'DYNAMIC', activeRiders: 10, ordersCreated: 150, odometerMetres: [1500, 2500],
      slaPct: 96.5, cumulativeP99LagMs: 11.234, cycleP95Ms: 1320, staleRejects: 4, fallbacks: 1,
      windowStartedAt: 0, now: 900_000,
    });
    expect(log).toMatchObject({ totalVktKm: 4, p99LoopLagMs: 11.23, durationS: 900, riderCount: 10, orderCount: 150 });
  });
});

import { experiencedLagPercentile } from '../src/modules/monitoring/domain/lag-statistics';

describe('monitoring: time-weighted event-loop lag', () => {
  it('is ~0 for an idle loop', () => {
    expect(experiencedLagPercentile(Array(1000).fill(0.2), 10, 99)).toBeLessThan(0.2);
  });

  it('surfaces a single long stall that a per-sample P99 would hide', () => {
    // 150 s of 10 ms ticks with ten 1.2 s solver stalls (MONOLITHIC baseline)
    const samples = [...Array(15_000).fill(0.2), ...Array(10).fill(1200)];
    const sorted = [...samples].sort((a, b) => a - b);
    expect(sorted[Math.ceil(0.99 * sorted.length) - 1]).toBeLessThan(1); // naive P99 misses it
    expect(experiencedLagPercentile(samples, 10, 99)).toBeGreaterThan(900);
  });
});

import { ScryptPasswordHasher } from '../src/shared/infrastructure/security/scrypt-password.hasher';

describe('shared: scrypt password hasher', () => {
  it('hashes and verifies without blocking, rejects wrong passwords', async () => {
    const h = new ScryptPasswordHasher();
    const hash = await h.hash('Admin@12345');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await h.verify('Admin@12345', hash)).toBe(true);
    expect(await h.verify('wrong', hash)).toBe(false);
  });
});

import { AuthUseCases } from '../src/modules/auth';
import type { AccountDirectory } from '../src/modules/auth';

describe('auth: separate account stores per console', () => {
  const hasher = { hash: async (p: string) => `h:${p}`, verify: async (p: string, h: string) => h === `h:${p}` };
  const tokens = { sign: (c: { role: string; sub: string }) => `${c.role}:${c.sub}`, verify: () => { throw new Error('unused'); } };
  const dir = (role: 'ADMIN' | 'DISPATCHER' | 'RIDER', email: string, claims = {}): AccountDirectory => ({
    role,
    findForLogin: async (e) => (e === email ? { id: `${role}-1`, email, name: role, passwordHash: 'h:pw', active: true, claims } : null),
    profile: async (id) => ({ id, email }),
    recordLogin: async () => {},
  });
  const auth = new AuthUseCases(
    [dir('ADMIN', 'boss@x.io', { isSuperAdmin: true }), dir('DISPATCHER', 'desk@x.io', { staffCode: 'D-001' }), dir('RIDER', 'r@x.io', { riderId: 'R-001' })],
    hasher, tokens as never, { now: () => 0 },
  );

  it('logs each account type into its own realm', async () => {
    expect((await auth.login('DISPATCHER', 'desk@x.io', 'pw')).token).toBe('DISPATCHER:DISPATCHER-1');
    expect((await auth.login('ADMIN', 'BOSS@x.io ', 'pw')).user.role).toBe('ADMIN');
  });

  it('a dispatcher cannot sign in to the admin realm (or a rider to the dispatcher realm)', async () => {
    await expect(auth.login('ADMIN', 'desk@x.io', 'pw')).rejects.toThrow(/Invalid email or password/);
    await expect(auth.login('DISPATCHER', 'r@x.io', 'pw')).rejects.toThrow(/Invalid email or password/);
  });
});
