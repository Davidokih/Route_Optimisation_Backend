import type Redis from 'ioredis';

import type { TrafficStore } from '../application/ports';
import { blend, type CellSpeed, type CellTraffic, LIVE_TTL_MS } from '../domain/fleet-traffic';

const LIVE_ALPHA = 0.4; // live picture reacts within a few pings
const HIST_ALPHA = 0.05; // history changes slowly (weeks of riding)
const HIST_TTL_S = 60 * 60 * 24 * 60; // keep 60 days

const parse = (h: Record<string, string>): CellSpeed | undefined =>
  h && h.speed ? { speedKmh: Number(h.speed), samples: Number(h.samples), updatedAt: Number(h.updatedAt) } : undefined;

/** Fleet speeds in Redis: live (15 min) and historical per hour-of-day (Lagos time). */
export class RedisTrafficStore implements TrafficStore {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
  ) {}

  private hour(at: number) {
    return new Date(at + 60 * 60_000).getUTCHours(); // Africa/Lagos = UTC+1, no DST
  }
  private liveKey(cell: string) { return `${this.prefix}traffic:live:${cell}`; }
  private histKey(cell: string, at: number) { return `${this.prefix}traffic:hist:${this.hour(at)}:${cell}`; }
  private get indexKey() { return `${this.prefix}traffic:live:index`; }

  async record(cell: string, speedKmh: number, at: number): Promise<void> {
    const [liveRaw, histRaw] = (await this.redis.pipeline().hgetall(this.liveKey(cell)).hgetall(this.histKey(cell, at)).exec())!.map(
      ([, v]) => v as Record<string, string>,
    );
    const prevLive = parse(liveRaw);
    const live = blend(prevLive && at - prevLive.updatedAt <= LIVE_TTL_MS ? prevLive : undefined, speedKmh, at, LIVE_ALPHA);
    const hist = blend(parse(histRaw), speedKmh, at, HIST_ALPHA);
    const asHash = (s: CellSpeed) => ({ speed: s.speedKmh.toFixed(2), samples: String(s.samples), updatedAt: String(s.updatedAt) });
    await this.redis
      .pipeline()
      .hset(this.liveKey(cell), asHash(live))
      .pexpire(this.liveKey(cell), LIVE_TTL_MS)
      .hset(this.histKey(cell, at), asHash(hist))
      .expire(this.histKey(cell, at), HIST_TTL_S)
      .zadd(this.indexKey, at, cell)
      .zremrangebyscore(this.indexKey, 0, at - LIVE_TTL_MS)
      .exec();
  }

  async get(cells: string[], at: number): Promise<Map<string, CellTraffic>> {
    const out = new Map<string, CellTraffic>();
    if (!cells.length) return out;
    const p = this.redis.pipeline();
    for (const c of cells) p.hgetall(this.liveKey(c)).hgetall(this.histKey(c, at));
    const res = (await p.exec())!;
    cells.forEach((c, i) => {
      const live = parse(res[i * 2][1] as Record<string, string>);
      const historical = parse(res[i * 2 + 1][1] as Record<string, string>);
      if (live || historical) out.set(c, { live, historical });
    });
    return out;
  }

  async liveCells(at: number, limit: number) {
    const cells = await this.redis.zrangebyscore(this.indexKey, at - LIVE_TTL_MS, '+inf', 'LIMIT', 0, limit);
    if (!cells.length) return [];
    const p = this.redis.pipeline();
    for (const c of cells) p.hgetall(this.liveKey(c));
    const res = (await p.exec())!;
    return cells
      .map((cell, i) => ({ cell, s: parse(res[i][1] as Record<string, string>) }))
      .filter((x): x is { cell: string; s: CellSpeed } => !!x.s && x.s.samples >= 2)
      .map((x) => ({ cell: x.cell, speedKmh: x.s.speedKmh, samples: x.s.samples }));
  }
}
