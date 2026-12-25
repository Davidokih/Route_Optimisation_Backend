import { describe, expect, it } from 'vitest';

import { applyFleetTraffic, cellOf, instructionFor, isUsableSample, isWorthSwitching, type NavRoute } from '../src/modules/navigation';

const NOW = 1_800_000_000_000;
const route = (): NavRoute => {
  const geometry = Array.from({ length: 11 }, (_, i) => ({ lat: 6.5, lng: 3.35 + i * 0.001 })); // ~1.1 km east
  return { id: 'r', geometry, steps: [], distanceM: 1100, baseDurationS: 132, durationS: 132, congestion: Array(10).fill('unknown'), summary: 'Ikorodu Road', source: 'osrm', fleetCoverage: 0 };
};

describe('navigation', () => {
  it('writes human turn instructions', () => {
    expect(instructionFor('turn', 'left', 'Allen Avenue')).toBe('Turn left onto Allen Avenue');
    expect(instructionFor('roundabout', 'right', 'Herbert Macaulay Way', 2)).toBe('At the roundabout, take the 2nd exit onto Herbert Macaulay Way');
    expect(instructionFor('arrive', undefined, '')).toBe('You have arrived at your destination');
  });

  it('re-estimates travel time with live fleet speeds and marks congestion', () => {
    const r = route();
    const slow = new Map(r.geometry.map((g) => [cellOf(g), { live: { speedKmh: 6, samples: 5, updatedAt: NOW - 60_000 } }]));
    const out = applyFleetTraffic(r, slow, NOW);
    expect(out.durationS).toBeGreaterThan(500); // ~1.1 km at 6 km/h
    expect(out.congestion.every((c) => c === 'severe')).toBe(true);
    expect(out.fleetCoverage).toBe(10);
  });

  it('ignores stale live data and keeps the engine estimate when nothing is known', () => {
    const r = route();
    const stale = new Map(r.geometry.map((g) => [cellOf(g), { live: { speedKmh: 6, samples: 5, updatedAt: NOW - 3_600_000 } }]));
    expect(Math.abs(applyFleetTraffic(r, stale, NOW).durationS - 132)).toBeLessThan(3);
  });

  it('only reroutes for a meaningful saving and filters bad samples', () => {
    expect(isWorthSwitching(1200, 900)).toBe(true);
    expect(isWorthSwitching(1200, 1100)).toBe(false); // < 2 min
    expect(isWorthSwitching(3000, 2800)).toBe(false); // < 15 %
    expect(isUsableSample(0.5)).toBe(false);
    expect(isUsableSample(300)).toBe(false);
    expect(isUsableSample(25)).toBe(true);
  });
});
