import { describe, expect, it } from 'vitest';

import { silentLogger } from '../src/shared/infrastructure/logger';

import { GeocodingUseCases, type GeocodingProvider, type Place } from '../src/modules/geocoding';

const place = (id: string, label: string, lat: number, lng: number): Place => ({ id, name: label, area: '', label, location: { lat, lng }, source: 'osm' });
const quiet = silentLogger;

function fakeProvider(results: Place[]) {
  let calls = 0;
  const p: GeocodingProvider = {
    name: 'osm',
    search: async () => { calls++; return results; },
    resolve: async () => null,
    reverse: async () => place('r', 'Ladejobi Street, Surulere', 0, 0),
  };
  return { p, calls: () => calls };
}

describe('geocoding', () => {
  it('drops addresses outside Lagos and duplicates, ignores short queries, caches', async () => {
    const f = fakeProvider([
      place('a', 'Oyedeji Street, Alaba', 6.46, 3.19),
      place('b', 'oyedeji  street, alaba', 6.46, 3.19), // duplicate
      place('c', 'Ayodele Alaba Street, Ifo (Ogun)', 6.82, 3.2), // outside Lagos
    ]);
    const uc = new GeocodingUseCases(f.p, quiet);
    expect(await uc.search('Oy', null, null)).toEqual([]);
    const res = await uc.search('Oyedeji', null, null);
    expect(res.map((r) => r.id)).toEqual(['a']);
    await uc.search('  oyedeji ', null, null);
    expect(f.calls()).toBe(1);
  });

  it('reverse geocoding keeps the exact clicked point', async () => {
    const uc = new GeocodingUseCases(fakeProvider([]).p, quiet);
    const r = await uc.reverse({ lat: 6.50203, lng: 3.34587 });
    expect(r?.label).toBe('Ladejobi Street, Surulere');
    expect(r?.location).toEqual({ lat: 6.50203, lng: 3.34587 });
  });

  it('turns provider outages into a friendly 503', async () => {
    const broken: GeocodingProvider = { name: 'osm', search: async () => { throw new Error('down'); }, resolve: async () => null, reverse: async () => null };
    await expect(new GeocodingUseCases(broken, quiet).search('Allen Avenue', null, null)).rejects.toMatchObject({ status: 503 });
  });
});
