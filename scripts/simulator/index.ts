/**
 * Simulated fleet agents + synthetic Lagos demand (thesis 3.7, Figure 3.1).
 *
 *  - N rider agents log in, open a Socket.io connection on /riders and stream GPS
 *    telemetry every 3 s, drive towards their locked stop and report arrivals.
 *  - An order generator posts orders following a time-inhomogeneous Poisson process
 *    around Victoria Island, Ikeja, Lekki Phase 1, Yaba and Surulere
 *    (30% Express / 70% Standard, 0.5-10 kg).
 *  - Random congestion episodes slow riders down (1.35x-1.85x), exercising the
 *    >20% delay trigger.
 *
 *   npm run simulate -- --riders 10 --rate 10 --duration 15 --speed 1 --strategy DYNAMIC --reset --capture
 */
import { io, type Socket } from 'socket.io-client';

/* ------------------------------- CLI args -------------------------------- */
const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const flag = (name: string) => argv.includes(`--${name}`);

const API = opt('api', 'http://localhost:4000');
const RIDERS = Number(opt('riders', '10'));
const RATE_PER_MIN = Number(opt('rate', '10'));
const DURATION_MIN = Number(opt('duration', '15'));
const SPEED = Number(opt('speed', '1')); // rider movement / dwell multiplier (orders are NOT scaled)
const STRATEGY = opt('strategy', '');
const DWELL_S = Number(opt('dwell', '300'));
// Your own administrator login - needed only for --reset and --capture.
const ADMIN_EMAIL = opt('admin-email', process.env.SIM_ADMIN_EMAIL ?? '');
const ADMIN_PASSWORD = opt('admin-password', process.env.SIM_ADMIN_PASSWORD ?? '');
const DISPATCHER_EMAIL = opt('dispatcher-email', 'dispatcher@routeopt.local');
const DISPATCHER_PASSWORD = opt('dispatcher-password', 'Dispatch@12345');
const TICK_MS = 3000;
const BASE_SPEED_KMH = 22;

/* ------------------------------ geography -------------------------------- */
const CLUSTERS = [
  { name: 'Victoria Island', lat: 6.4281, lng: 3.4219, weight: 0.25 },
  { name: 'Ikeja', lat: 6.6018, lng: 3.3515, weight: 0.25 },
  { name: 'Lekki Phase 1', lat: 6.4474, lng: 3.472, weight: 0.2 },
  { name: 'Yaba', lat: 6.5095, lng: 3.3711, weight: 0.15 },
  { name: 'Surulere', lat: 6.5, lng: 3.35, weight: 0.15 },
];
type LatLng = { lat: number; lng: number };

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
function pickCluster() {
  let r = Math.random();
  for (const c of CLUSTERS) if ((r -= c.weight) <= 0) return c;
  return CLUSTERS[0];
}
function pointNear(c: LatLng, km = 1.2): LatLng {
  return { lat: clamp(c.lat + (gauss() * km) / 111, 6.41, 6.69), lng: clamp(c.lng + (gauss() * km) / 111, 3.11, 3.64) };
}
function distM(a: LatLng, b: LatLng) {
  const R = 6_371_000, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bearing(a: LatLng, b: LatLng) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}
/** Poisson sample (Knuth). */
function poisson(lambda: number) {
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= Math.random(); } while (p > L);
  return k - 1;
}

/* --------------------------------- HTTP ---------------------------------- */
async function http<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
const login = (realm: 'admin' | 'dispatcher' | 'rider', email: string, password: string) =>
  http<{ token: string }>(`/api/auth/${realm}/login`, { method: 'POST', body: JSON.stringify({ email, password }) }).then((r) => r.token);

/* ------------------------------ rider agent ------------------------------ */
interface RouteStop { stopId: string; type: string; location: LatLng }

class RiderAgent {
  socket!: Socket;
  pos: LatLng;
  route: RouteStop[] = [];
  dwellLeftS = 0;
  congestion = 1;
  congestionLeftS = 0;
  completed = 0;
  private reporting = false;

  constructor(readonly riderId: string, private readonly token: string) {
    this.pos = pointNear(pickCluster(), 2);
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = io(`${API}/riders`, { auth: { token: this.token, lat: this.pos.lat, lng: this.pos.lng }, transports: ['websocket'] });
      this.socket.on('route:update', ({ route }: { route: RouteStop[] }) => {
        const prevFirst = this.route[0]?.stopId;
        this.route = route;
        if (route[0]?.stopId !== prevFirst) this.dwellLeftS = 0;
      });
      this.socket.on('error:fatal', (msg: string) => console.error(`[${this.riderId}] ${msg}`));
      this.socket.once('connect', () => resolve());
      this.socket.once('connect_error', reject);
    });
  }

  tick(dtS: number) {
    // random congestion episodes (peak-hour edge multipliers 1.35x - 1.85x)
    if (this.congestionLeftS > 0) {
      this.congestionLeftS -= dtS;
      if (this.congestionLeftS <= 0) this.congestion = 1;
    } else if (Math.random() < 0.01 * (dtS / 3)) {
      this.congestion = 1.35 + Math.random() * 0.5;
      this.congestionLeftS = 300 + Math.random() * 600;
    }

    let speedKmh = 0;
    let heading = 0;
    const target = this.route[0];
    if (target && !this.reporting) {
      const d = distM(this.pos, target.location);
      const step = ((BASE_SPEED_KMH / this.congestion) / 3.6) * dtS * 1.0;
      if (d <= Math.max(25, step)) {
        this.pos = { ...target.location };
        this.dwellLeftS += dtS;
        if (this.dwellLeftS >= DWELL_S) this.arrive(target.stopId);
      } else {
        const f = step / d;
        heading = bearing(this.pos, target.location);
        this.pos = { lat: this.pos.lat + (target.location.lat - this.pos.lat) * f, lng: this.pos.lng + (target.location.lng - this.pos.lng) * f };
        speedKmh = BASE_SPEED_KMH / this.congestion;
      }
    }
    this.socket.emit('telemetry', { lat: this.pos.lat, lng: this.pos.lng, speedKmh: Math.round(speedKmh * 10) / 10, heading: Math.round(heading) });
  }

  private arrive(stopId: string) {
    this.reporting = true;
    this.socket.emit('stop:arrived', { stopId }, (res: { ok: boolean; error?: string; data?: { route: RouteStop[] } }) => {
      this.reporting = false;
      this.dwellLeftS = 0;
      if (res.ok && res.data) {
        this.route = res.data.route;
        if (stopId.endsWith(':D')) this.completed++;
      } else {
        console.warn(`[${this.riderId}] arrival ${stopId} rejected: ${res.error}`);
        this.route = this.route.filter((s) => s.stopId !== stopId);
      }
    });
  }
}

/* --------------------------------- main ---------------------------------- */
async function main() {
  console.log(`Simulator -> ${API} | riders=${RIDERS} rate=${RATE_PER_MIN}/min duration=${DURATION_MIN}min speed=${SPEED}x`);
  if ((flag('reset') || flag('capture')) && !(ADMIN_EMAIL && ADMIN_PASSWORD)) {
    throw new Error('--reset / --capture need your admin login: add --admin-email you@x.com --admin-password ... (or SIM_ADMIN_EMAIL / SIM_ADMIN_PASSWORD)');
  }
  const adminToken = ADMIN_EMAIL ? await login('admin', ADMIN_EMAIL, ADMIN_PASSWORD) : '';
  // orders are placed by a dispatcher account, so each order records who created it
  const dispatcherToken = await login('dispatcher', DISPATCHER_EMAIL, DISPATCHER_PASSWORD);

  if (flag('reset')) {
    await http('/api/admin/fleet/reset', { method: 'POST', token: adminToken });
    console.log('Fleet and metrics reset');
  }
  if (STRATEGY) {
    await http('/api/strategy', { method: 'PUT', token: dispatcherToken, body: JSON.stringify({ strategy: STRATEGY }) });
    console.log(`Strategy set to ${STRATEGY}`);
  }

  const agents: RiderAgent[] = [];
  for (let n = 1; n <= RIDERS; n++) {
    const id = String(n).padStart(3, '0');
    const token = await login('rider', `rider${id}@fleet.local`, 'Rider@12345');
    const agent = new RiderAgent(`R-${id}`, token);
    await agent.connect();
    agents.push(agent);
  }
  console.log(`${agents.length} riders online`);
  if (flag('reset')) {
    // warm-up excluded from the measurement window (logins, first sockets, JIT)
    await new Promise((r) => setTimeout(r, 3000));
    await http('/api/admin/metrics/reset', { method: 'POST', token: adminToken });
    console.log('Metrics window started');
  }

  const dtS = (TICK_MS / 1000) * SPEED;
  const riderTimer = setInterval(() => agents.forEach((a) => a.tick(dtS)), TICK_MS);

  let created = 0;
  let failed = 0;
  const started = Date.now();
  const endAt = started + (DURATION_MIN * 60_000) / 1; // wall-clock duration
  const orderTimer = setInterval(async () => {
    const simMin = ((Date.now() - started) / 60_000) * SPEED;
    // time-inhomogeneous rate: two demand peaks per simulated hour
    const rate = RATE_PER_MIN * (1 + 0.6 * Math.sin((2 * Math.PI * simMin) / 30));
    const n = poisson(rate / 60); // --rate is orders per *real* minute (solver time does not scale)
    for (let i = 0; i < n; i++) {
      const from = pickCluster();
      let to = pickCluster();
      if (Math.random() < 0.5) to = from;
      const express = Math.random() < 0.3;
      try {
        await http('/api/orders', {
          method: 'POST', token: dispatcherToken,
          body: JSON.stringify({
            pickup: pointNear(from), dropoff: pointNear(to), priority: express ? 'EXPRESS' : 'STANDARD',
            weightKg: Math.round((0.5 + Math.random() * 9.5) * 10) / 10,
            pickupAddress: `${from.name} merchant`, dropoffAddress: `${to.name} customer`,
            customerName: `Customer ${Math.floor(Math.random() * 9000) + 1000}`,
          }),
        });
        created++;
      } catch (err) {
        failed++;
        console.warn(String(err));
      }
    }
  }, 1000);

  const statusTimer = setInterval(async () => {
    const m = await http<any>('/api/metrics', { token: dispatcherToken }).catch(() => null); // eslint-disable-line @typescript-eslint/no-explicit-any
    const done = agents.reduce((s, a) => s + a.completed, 0);
    console.log(
      `[${Math.round((Date.now() - started) / 1000)}s] orders=${created} delivered=${done} ` +
        (m ? `p99Lag=${m.loop.current?.p99 ?? 0}ms cycleP95=${m.cycle.p95}ms committed=${m.counters.committed} stale=${m.counters.stale} fallback=${m.counters.fallbacks} circuit=${m.circuit.state} sla=${m.slaPct ?? '-'}%` : ''),
    );
  }, 15_000);

  const finish = async () => {
    clearInterval(riderTimer);
    clearInterval(orderTimer);
    clearInterval(statusTimer);
    if (flag('capture')) {
      const log = await http<any>('/api/admin/benchmarks', { // eslint-disable-line @typescript-eslint/no-explicit-any
        method: 'POST', token: adminToken,
        body: JSON.stringify({ notes: `simulator riders=${RIDERS} rate=${RATE_PER_MIN}/min duration=${DURATION_MIN}min speed=${SPEED}x`, riderCount: RIDERS, orderCount: created }),
      });
      console.log('Benchmark captured:', log);
    }
    console.log(`Finished: ${created} orders created (${failed} failed).`);
    agents.forEach((a) => a.socket.disconnect());
    process.exit(0);
  };
  setTimeout(finish, endAt - started);
  process.on('SIGINT', finish);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
