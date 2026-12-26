# backend: the real-time orchestration tier

The backend is the **centre of the platform** (Tier 2 in thesis Figure 3.1). It is a Node.js + Express + Socket.io server that:

- holds the **live fleet state** (riders, routes, open orders) in Redis, with a monotonic `state_version`;
- accepts orders from dispatchers and **decides when to re-plan routes**, using the hybrid rolling-horizon controller;
- calls **Route_calculator** (Python / OR-Tools) to plan routes, guarded by a **circuit breaker** with a **greedy fallback**;
- streams **rider GPS telemetry** in and **routes and fleet snapshots** out over WebSockets;
- serves **turn-by-turn navigation, fleet-learned traffic and address search** to the apps;
- stores accounts, history, solver runs, benchmarks and the audit log in **MongoDB**;
- measures the thesis metrics: event-loop lag, optimization latency, stale-plan rejections and fallbacks.

```
 User_frontend (dispatch)  ─┐                         ┌─ Redis   live fleet state + state_version + fleet traffic
 User_frontend (/rider)    ─┼─ REST + Socket.io ──▶ backend ─┼─ MongoDB accounts, order history, runs, benchmarks, audit
 admin                     ─┘                         ├─ Route_calculator  (HTTP, version-tagged, circuit breaker)
                                                      └─ OSRM / Mapbox / Photon (directions, traffic, address search)
```

## How it works, end to end

### 1. An order arrives
1. A dispatcher signs in to the dispatch console and creates an order (`POST /api/orders`). The order is stamped with `createdBy` (the dispatcher's id, name and staff code) and an SLA deadline: 45 min for Express, 90 min for Standard.
2. **Insertion triage** (thesis §3.6.1 step 2) runs within a hard 5 ms budget. It checks the 5 nearest online riders for a slot after their committed stop that keeps capacity and every existing delivery on time. If one fits, the order is **ASSIGNED** straight away; otherwise it stays **PENDING**.
3. The order is written to Redis through the **mutation queue**. That queue serialises every change to fleet state, so read-modify-write sequences can never interleave.

### 2. The rolling-horizon controller re-plans
A global optimization cycle starts when one of these happens (thesis FR3):
- **3 unoptimized orders** have built up (batch);
- **15 seconds** pass while work is pending (timer);
- a rider's remaining route runs **more than 20 % late** (delay);
- a rider goes offline, a dispatcher presses *Optimize now*, or the previous cycle's plan went stale.

Each cycle:
1. **Takes a snapshot** of the fleet, tagged with the current `state_version`.
2. **Builds the problem.** Each rider's committed stop (`lockedStopId`) is kept as their route origin; it is never re-planned. Parcels already on board are forced to stay with their rider.
3. **Passes the circuit breaker**, then calls Route_calculator with a 2,000 ms timeout.
4. **Commits only if `state_version` is unchanged** (optimistic concurrency, FR4). If it changed, it checks *what* changed: new orders or GPS updates are harmless, so the plan is re-applied to the fresh state (a "rebase"). A real conflict (an order picked up, cancelled or completed, a rider offline, a locked leg changed) rejects the plan as **STALE** and triggers a new cycle.
5. **Pushes the new routes** to each rider's app and a fleet snapshot to every dashboard, and records the run in MongoDB.

The routing strategy can be switched for experiments:
- **DYNAMIC**: OR-Tools, as above (the thesis system).
- **GREEDY**: nearest-neighbour dispatch on every order.
- **STATIC**: planning waves every 5 minutes; existing routes are frozen.
- **MONOLITHIC**: the solver runs *inside* Node.js and blocks the event loop on purpose, as the baseline that shows why decoupling matters.

### 3. Resilience: circuit breaker and greedy fallback
Three consecutive solver failures or timeouts trip the breaker **OPEN** for 30 s (thesis FR5). While it is open, every cycle is dispatched instantly by the in-memory nearest-neighbour heuristic, so orders keep flowing. After 30 s one *half-open* trial call decides whether it closes again. Greedy plans are computed and committed inside the mutation queue, so they can never go stale.

### 4. Riders on the road
- The rider app connects to the `/riders` socket namespace and sends GPS **every 3 seconds** (FR1). Positions are stored apart from structural state, so GPS does not invalidate plans. The odometer accumulates distance travelled (VKT) and ignores GPS jumps.
- **Arriving at a pickup** turns the order **IN_TRANSIT**. **Arriving at the dropoff** turns it **COMPLETED**, records whether it was late, and archives it to MongoDB. The rider's next stop then becomes their committed leg.
- When a rider **goes offline**, their unstarted pickups go back to the pool; parcels already on board stay with them.

### 5. Navigation and fleet traffic
- `POST /navigation/directions` returns up to 3 drivable routes with turn-by-turn steps. They come from OSRM by default, or from Mapbox `driving-traffic` (live traffic) when `MAPBOX_TOKEN` is set.
- Each GPS ping records the rider's speed in its ~165 m road cell (Redis): a **live** value that expires after 15 minutes, and a **per-hour-of-day history** of how fast riders get through that cell.
- Routes are re-scored with those speeds, so the recommendation favours roads riders actually moved fast on. `POST /navigation/reroute-check`, called every 30 s by the app, offers a faster route when the saving is at least 2 min and 15 %.

### 6. Address search
`/geocode/search` (autocomplete) and `/geocode/reverse` (click on the map) are restricted to Lagos and cached. The provider is chosen automatically: Google Places when `GOOGLE_MAPS_API_KEY` is set, then Mapbox, then free OpenStreetMap (Photon).

## Clean architecture layout

`src/` contains exactly two folders, plus the composition root:

```
src/
├── shared/                         cross-cutting building blocks
│   ├── application/ports.ts        Logger, Clock, EventPublisher, PasswordHasher, AuthenticatedUser...
│   ├── config/env.ts               validated environment variables (zod)
│   ├── domain/                     errors, geo maths (Lagos bounds, travel estimator), account helpers
│   ├── http/                       Express app, auth guards, error handler, pino-http request logger
│   ├── infrastructure/             MongoDB/Redis connections, pino logger, scrypt password hasher
│   └── realtime/socket-server.ts   Socket.io namespaces /riders and /dashboard
├── modules/                        one folder per feature, each with domain/ application/ infrastructure/ presentation/ + index.ts
│   ├── auth            login per account type (admin / dispatcher / rider), JWT
│   ├── admins          `admins` collection, super-admin rules, first-run setup
│   ├── dispatchers     `dispatchers` collection (staff code, zones, shift)
│   ├── riders          `riders` collection (vehicle, capacity), registry ↔ live state
│   ├── fleet           Order / RiderState entities, Redis versioned store, mutation queue, broadcaster
│   ├── orders          order lifecycle, insertion triage, order history
│   ├── optimization    rolling-horizon controller, circuit breaker, greedy, Route_calculator gateway
│   ├── tracking        rider online/offline, 3 s telemetry, stop arrivals, odometer
│   ├── navigation      directions, fleet-learned traffic, rerouting
│   ├── geocoding       address autocomplete / reverse geocoding
│   ├── settings        tunable configuration (penalty ratio, triggers, breaker...)
│   ├── monitoring      event-loop lag (time-weighted P99), counters, cycle latency
│   ├── benchmarks      Benchmark_Log records for Chapter 4
│   ├── audit           every admin action
│   └── system          overview, live-metrics heartbeat, fleet/metrics reset
└── main.ts                         composition root: the only file that knows the concrete adapters
```

Rules: **domain** and **application** never import Express, Mongoose, ioredis, Socket.io or zod (business logic is independent of dependencies). Modules use each other only through their `index.ts`. The backing services are adapters behind ports, so replacing Redis, MongoDB or OR-Tools touches only `infrastructure/` and `main.ts`.

## Data

**Redis** (prefix `rop:`), the authoritative live state:

| Key | Content |
|---|---|
| `state_version` | monotonic integer, incremented atomically (Lua) on every structural write |
| `rider:{id}` / `pos:{id}` | rider route + lock / last GPS position, speed, odometer |
| `orders:open`, `order:{id}` | open orders |
| `sync_metadata` | circuit state, consecutive failures, active job (thesis Table 3.4) |
| `traffic:live:{cell}`, `traffic:hist:{hour}:{cell}` | fleet-learned speeds |

**MongoDB** (database `route_optimization`): `admins`, `dispatchers`, `riders`, `order_history`, `solver_runs`, `benchmark_logs`, `audit_log`, `system_config`.

## API

Prefix `/api`. Send `Authorization: Bearer <token>` from a login.

| Area | Endpoints | Who |
|---|---|---|
| Setup | `GET /setup/status`, `POST /setup/admin` (only while no admin exists) | public |
| Auth | `POST /auth/admin/login`, `POST /auth/dispatcher/login`, `POST /auth/rider/login`, `GET /auth/me` | public / any |
| Fleet & orders | `GET /fleet`, `GET /orders`, `POST /orders`, `POST /orders/:id/cancel`, `GET /orders/history`, `POST /optimize`, `PUT /strategy`, `GET /metrics` | dispatcher, admin |
| Address search | `GET /geocode/search`, `GET /geocode/place/:id`, `GET /geocode/reverse` | dispatcher, admin |
| Rider | `GET /rider/route`, `POST /rider/telemetry`, `POST /rider/arrive` (REST fallback for the socket) | rider |
| Navigation | `POST /navigation/directions`, `POST /navigation/reroute-check` · `GET /navigation/traffic` | rider · any signed-in user |
| Admin | `/admin/system`, `/admin/admins`, `/admin/dispatchers`, `/admin/riders`, `/admin/config` (+ `/reset`), `/admin/circuit/reset\|trip`, `/admin/chaos`, `/admin/solver-runs`, `/admin/benchmarks`, `/admin/audit`, `/admin/order-stats`, `/admin/metrics/reset`, `/admin/fleet/reset` | admin (managing admins: super admin) |

**Socket.io** (send `auth: { token }` on connect):

| Namespace | Client → server | Server → client |
|---|---|---|
| `/riders` | `telemetry {lat,lng,speedKmh,heading}`, `stop:arrived {stopId}` (with ack) | `route:update {route, lockedStopId}`, `error:fatal` |
| `/dashboard` | none | `fleet:snapshot`, `rider:position`, `metrics` (every 2 s), `cycle:completed`, `log` |

## Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `PORT`, `CORS_ORIGINS` | HTTP port (4000), allowed frontend origins |
| `MONGODB_URI`, `MONGODB_DB` | local MongoDB (`mongodb://localhost:27017`) or Atlas |
| `REDIS_URL`, `REDIS_PREFIX` | Redis (`logistic-redis` container) |
| `ROUTE_CALCULATOR_URL`, `ROUTE_CALCULATOR_API_KEY` | the Python solver |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | login tokens |
| `SETUP_TOKEN` | optional secret for the first-run admin setup screen |
| `GOOGLE_MAPS_API_KEY`, `MAPBOX_TOKEN` | optional: better address search, live traffic |
| `OSRM_URL` | optional self-hosted OSRM for navigation (default: public OSRM demo server) |
| `LOG_LEVEL`, `LOG_PRETTY`, `LOG_FILE` | pino logging (see below) |

Runtime parameters such as the penalty ratio, batch size, timer, delay threshold, solver timeout, GLS budget and breaker settings live in MongoDB. Edit them in **admin → Configuration**. The defaults are the thesis values.

## Running

Prerequisites: Node 20+, Redis (`docker start logistic-redis`), local MongoDB, Route_calculator (`docker compose up -d route-calculator`).

```bash
npm install
npm run dev                    # http://localhost:4000 (restarts on change)
npm run create-admin -- --name "Your Name" --email you@example.com --password "..."   # or use the admin console's setup screen
npm run seed -- --riders 25    # demo dispatcher D-001 + riders R-001..R-025 (never an admin)
npm run simulate -- --riders 10 --rate 10 --duration 15 --speed 10 --strategy DYNAMIC --reset --capture --admin-email you@example.com --admin-password "..."
```

What the **simulator** (`scripts/simulator`) does:
- logs rider agents in over the real socket and drives them towards their stops, sending telemetry every 3 s;
- creates orders as dispatcher D-001 with a time-varying Poisson process around Victoria Island, Ikeja, Lekki, Yaba and Surulere;
- injects congestion episodes;
- with `--capture`, saves a Benchmark_Log row at the end.

## Logs

Every action is logged with **pino**, one line per event, tagged by module:
- `[http]`: each request and its outcome
- `[queue]`: job added / removed from the queue / completed / rejected
- `[orders]`, `[optimizer]`, `[solver]`, `[redis]`: the order lifecycle, optimization cycles, solver calls, state writes
- `[tracking]`, `[socket]`, `[auth]`, `[audit]`, `[database]`: riders, connections, logins, admin actions, MongoDB/Redis connection problems

Failures are written as WARN or ERROR with the reason, and unexpected ones include a stack trace. `LOG_LEVEL=trace` adds every GPS ping. `LOG_FILE=logs/backend.log` also writes JSON lines to that file. Passwords and tokens are always redacted.

## Tests

```bash
npm test          # vitest: 31 tests
npm run typecheck
```

The tests cover:
- the circuit-breaker state machine;
- snapshot building and committed-leg preservation;
- plan application;
- greedy fallback and insertion triage, including its time budget;
- the controller with in-memory adapters: commit, stale rejection, rebase, timeout → fallback → breaker open;
- the time-weighted lag statistics;
- account rules (super admin, self-lockout, login realms);
- benchmarks, geocoding and navigation (traffic re-scoring, reroute rule).
