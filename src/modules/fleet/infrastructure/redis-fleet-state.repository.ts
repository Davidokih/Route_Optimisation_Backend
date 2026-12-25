import type Redis from 'ioredis';

import type { Logger } from '../../../shared/application/ports';
import { silentLogger } from '../../../shared/infrastructure/logger';

import type { Order } from '../domain/order';
import { isOpen } from '../domain/order';
import type { RiderPosition, RiderState, RiderView } from '../domain/rider';
import type { CommitResult, FleetMutation, FleetSnapshot, FleetStateRepository } from '../application/ports';

/**
 * Atomic compare-and-commit. Applies every write and increments state_version in
 * one Redis transaction, but only when the caller's expected version still matches
 * (ARGV[1] empty = unconditional). Returns {committed(0|1), version}.
 */
const COMMIT_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if ARGV[1] ~= '' and tonumber(ARGV[1]) ~= current then
  return {0, current}
end
local ops = cjson.decode(ARGV[2])
for _, op in ipairs(ops) do
  local kind = op[1]
  if kind == 'set' then redis.call('SET', op[2], op[3])
  elseif kind == 'del' then redis.call('DEL', op[2])
  elseif kind == 'sadd' then redis.call('SADD', op[2], op[3])
  elseif kind == 'srem' then redis.call('SREM', op[2], op[3])
  elseif kind == 'zrem' then redis.call('ZREM', op[2], op[3])
  end
end
local v = redis.call('INCR', KEYS[1])
redis.call('HSET', KEYS[2], 'state_version', v, 'last_mutated_at', ARGV[3])
return {1, v}
`;

type Op = [string, string, string?];

export class RedisFleetStateRepository implements FleetStateRepository {
  private readonly k;

  constructor(
    private readonly redis: Redis,
    prefix: string,
    private readonly logger: Logger = silentLogger,
  ) {
    this.k = {
      version: `${prefix}state_version`,
      meta: `${prefix}sync_metadata`,
      riders: `${prefix}riders`,
      rider: (id: string) => `${prefix}rider:${id}`,
      pos: (id: string) => `${prefix}pos:${id}`,
      geo: `${prefix}geo:riders`,
      openOrders: `${prefix}orders:open`,
      order: (id: string) => `${prefix}order:${id}`,
    };
    this.redis.defineCommand('ropCommit', { numberOfKeys: 2, lua: COMMIT_LUA });
  }

  async ping(): Promise<number> {
    const t0 = performance.now();
    await this.redis.ping();
    return Math.round((performance.now() - t0) * 100) / 100;
  }

  async getVersion(): Promise<number> {
    return Number((await this.redis.get(this.k.version)) ?? 0);
  }

  async snapshot(): Promise<FleetSnapshot> {
    const [[, version], [, riderIds], [, orderIds]] = (await this.redis
      .pipeline()
      .get(this.k.version)
      .smembers(this.k.riders)
      .smembers(this.k.openOrders)
      .exec()) as [[null, string | null], [null, string[]], [null, string[]]];

    const riderKeys = riderIds.flatMap((id) => [this.k.rider(id), this.k.pos(id)]);
    const orderKeys = orderIds.map((id) => this.k.order(id));
    const [riderVals, orderVals] = await Promise.all([
      riderKeys.length ? this.redis.mget(riderKeys) : Promise.resolve([] as (string | null)[]),
      orderKeys.length ? this.redis.mget(orderKeys) : Promise.resolve([] as (string | null)[]),
    ]);

    const riders: RiderView[] = [];
    for (let i = 0; i < riderIds.length; i++) {
      const state = riderVals[i * 2];
      if (!state) continue;
      const pos = riderVals[i * 2 + 1];
      riders.push({ ...(JSON.parse(state) as RiderState), position: pos ? (JSON.parse(pos) as RiderPosition) : null });
    }
    const orders = orderVals.filter((v): v is string => !!v).map((v) => JSON.parse(v) as Order);
    return { version: Number(version ?? 0), riders: riders.sort((a, b) => a.id.localeCompare(b.id)), orders };
  }

  async getRider(id: string): Promise<RiderView | null> {
    const [state, pos] = await this.redis.mget(this.k.rider(id), this.k.pos(id));
    if (!state) return null;
    return { ...(JSON.parse(state) as RiderState), position: pos ? JSON.parse(pos) : null };
  }

  async getOrder(id: string): Promise<Order | null> {
    const raw = await this.redis.get(this.k.order(id));
    return raw ? (JSON.parse(raw) as Order) : null;
  }

  async getPosition(riderId: string): Promise<RiderPosition | null> {
    const raw = await this.redis.get(this.k.pos(riderId));
    return raw ? (JSON.parse(raw) as RiderPosition) : null;
  }

  async mutate(m: FleetMutation, expectedVersion?: number): Promise<CommitResult> {
    const ops: Op[] = [];
    for (const r of m.riders ?? []) {
      const { position: _p, ...state } = r as RiderState & { position?: unknown };
      ops.push(['set', this.k.rider(r.id), JSON.stringify(state)], ['sadd', this.k.riders, r.id]);
    }
    for (const id of m.removeRiderIds ?? []) {
      ops.push(['del', this.k.rider(id)], ['del', this.k.pos(id)], ['srem', this.k.riders, id], ['zrem', this.k.geo, id]);
    }
    for (const o of m.orders ?? []) {
      if (isOpen(o)) {
        ops.push(['set', this.k.order(o.id), JSON.stringify(o)], ['sadd', this.k.openOrders, o.id]);
      } else {
        ops.push(['del', this.k.order(o.id)], ['srem', this.k.openOrders, o.id]);
      }
    }
    const [committed, version] = (await (this.redis as Redis & { ropCommit: (...a: unknown[]) => Promise<[number, number]> }).ropCommit(
      this.k.version,
      this.k.meta,
      expectedVersion === undefined ? '' : String(expectedVersion),
      JSON.stringify(ops),
      String(Date.now()),
    )) as [number, number];
    const summary = {
      riders: m.riders?.map((r) => r.id), orders: m.orders?.map((o) => `${o.id}:${o.status}`), removedRiders: m.removeRiderIds,
    };
    if (committed === 1) {
      this.logger.debug('redis: fleet state written', { stateVersion: Number(version), expectedVersion, ...summary });
    } else {
      this.logger.warn('redis: write rejected, state_version changed (stale)', { expectedVersion, currentVersion: Number(version), ...summary });
    }
    return { committed: committed === 1, version: Number(version) };
  }

  async updatePosition(riderId: string, position: RiderPosition, bumpVersion: boolean): Promise<void> {
    const p = this.redis
      .pipeline()
      .set(this.k.pos(riderId), JSON.stringify(position))
      .geoadd(this.k.geo, position.location.lng, position.location.lat, riderId);
    if (bumpVersion) p.incr(this.k.version);
    await p.exec();
  }

  async saveMeta(meta: Record<string, string | number>): Promise<void> {
    await this.redis.hset(this.k.meta, meta);
  }

  async clearOrders(): Promise<void> {
    const ids = await this.redis.smembers(this.k.openOrders);
    const p = this.redis.pipeline();
    for (const id of ids) p.del(this.k.order(id));
    p.del(this.k.openOrders);
    p.incr(this.k.version);
    await p.exec();
  }

  async resetOdometers(): Promise<void> {
    const ids = await this.redis.smembers(this.k.riders);
    for (const id of ids) {
      const pos = await this.getPosition(id);
      if (pos) await this.redis.set(this.k.pos(id), JSON.stringify({ ...pos, odometerM: 0 }));
    }
  }
}
