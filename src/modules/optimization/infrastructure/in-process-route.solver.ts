import type { RouteSolverGateway, SolveRequest, SolveResponse } from '../application/ports';
import type { TravelEstimator } from '../../../shared/domain/geo';
import { greedyPlan } from '../domain/greedy-dispatcher';
import type { ProblemRider, ProblemStop } from '../domain/routing';

/**
 * MONOLITHIC baseline (thesis sprint 4): a CPU-bound local search executed
 * synchronously on the Node.js main thread. It intentionally blocks the event
 * loop for `timeLimitMs`, reproducing the head-of-line blocking that the
 * decoupled Route_calculator architecture is designed to eliminate.
 */
export class InProcessRouteSolver implements RouteSolverGateway {
  readonly engine = 'IN_PROCESS' as const;

  constructor(private readonly estimator: TravelEstimator) {}

  async solve(req: SolveRequest): Promise<SolveResponse> {
    const t0 = performance.now();
    const p = req.problem;
    const est = this.estimator.withCongestion(p.congestionMultiplier);
    const seed = greedyPlan(p, new Map(), est);
    const byId = new Map(p.stops.map((s) => [s.stopId, s]));
    const routes: ProblemStop[][] = p.riders.map(
      (r) => seed.routes.find((x) => x.riderId === r.riderId)?.stops.map((s) => byId.get(s.stopId)!) ?? [],
    );

    const cost = (rider: ProblemRider, route: ProblemStop[]): number => {
      let t = rider.availableInS;
      let load = rider.loadKg;
      let c = 0;
      let cur = rider.origin;
      for (const s of route) {
        const dt = est.durationS(cur, s.location);
        t += dt;
        c += dt;
        load += s.type === 'PICKUP' ? s.weightKg : -s.weightKg;
        if (load > rider.capacityKg) c += 1e7;
        if (s.type === 'DROPOFF' && t > s.deadlineS) {
          c += (t - s.deadlineS) * p.penaltyRatio * (s.priority === 'EXPRESS' ? p.expressMultiplier : 1);
        }
        t += s.serviceS;
        cur = s.location;
      }
      return c;
    };

    const movable = [...new Set(p.stops.filter((s) => !s.forcedRiderId && s.type === 'PICKUP').map((s) => s.orderId))];
    const deadline = t0 + p.timeLimitMs;
    // Synchronous on purpose: no await inside the search loop.
    while (performance.now() < deadline && movable.length && routes.length) {
      const orderId = movable[Math.floor(Math.random() * movable.length)];
      const from = routes.findIndex((r) => r.some((s) => s.orderId === orderId));
      if (from < 0) continue;
      const pick = routes[from].find((s) => s.orderId === orderId && s.type === 'PICKUP')!;
      const drop = routes[from].find((s) => s.orderId === orderId && s.type === 'DROPOFF')!;
      const stripped = routes[from].filter((s) => s.orderId !== orderId);
      const to = Math.floor(Math.random() * routes.length);
      const target = to === from ? stripped : routes[to];
      const before = cost(p.riders[from], routes[from]) + (to === from ? 0 : cost(p.riders[to], routes[to]));
      let best: ProblemStop[] | null = null;
      let bestCost = Infinity;
      for (let i = 0; i <= target.length; i++) {
        for (let j = i; j <= target.length; j++) {
          const cand = [...target];
          cand.splice(j, 0, drop);
          cand.splice(i, 0, pick);
          const c = cost(p.riders[to], cand) + (to === from ? 0 : cost(p.riders[from], stripped));
          if (c < bestCost) {
            bestCost = c;
            best = cand;
          }
        }
      }
      if (best && bestCost < before - 1e-6) {
        if (to !== from) routes[from] = stripped;
        routes[to] = best;
      }
    }

    let distanceM = 0;
    p.riders.forEach((r, i) => {
      let cur = r.origin;
      for (const s of routes[i]) {
        distanceM += est.distanceM(cur, s.location);
        cur = s.location;
      }
    });
    return {
      jobId: req.jobId,
      stateVersion: req.stateVersion,
      plan: {
        routes: p.riders.map((r, i) => ({ riderId: r.riderId, stops: routes[i].map((s) => ({ stopId: s.stopId })) })),
        unassigned: seed.unassigned,
        distanceM: Math.round(distanceM),
        solveMs: Math.round(performance.now() - t0),
        matrixSource: 'in-process-haversine',
      },
    };
  }
}
