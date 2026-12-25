import type { Logger } from '../../../shared/application/ports';
import { silentLogger } from '../../../shared/infrastructure/logger';
import {
  type ChaosSettings,
  type RouteSolverGateway,
  type SolveRequest,
  type SolveResponse,
  type SolverAdminGateway,
  SolverTimeoutError,
} from '../application/ports';

interface WireResponse {
  state_version: number;
  job_id: string;
  status: string;
  routes: { rider_id: string; stops: { stop_id: string; eta_s: number; late_s: number }[] }[];
  unassigned: string[];
  solve_ms: number;
  matrix_source: string;
  total_distance_m: number;
  total_late_s: number;
}

/** Adapter for the Python Route_calculator (FastAPI + Google OR-Tools). */
export class HttpRouteSolverGateway implements RouteSolverGateway, SolverAdminGateway {
  readonly engine = 'ORTOOLS' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly logger: Logger = silentLogger,
  ) {}

  private async call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = performance.now();
    const method = init.method ?? 'GET';
    this.logger.debug('route_calculator: request', { method, path, timeoutMs });
    try {
      const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, ...(init.headers ?? {}) },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as T;
      this.logger.debug('route_calculator: response', { method, path, status: res.status, ms: Math.round(performance.now() - t0) });
      return body;
    } catch (err) {
      const ms = Math.round(performance.now() - t0);
      if ((err as Error).name === 'AbortError') {
        this.logger.error('route_calculator: request timed out', { method, path, timeoutMs, ms });
        throw new SolverTimeoutError(`Route_calculator exceeded ${timeoutMs}ms`);
      }
      this.logger.error('route_calculator: request failed', { method, path, ms, url: this.baseUrl, err });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async solve(req: SolveRequest): Promise<SolveResponse> {
    const p = req.problem;
    const body = {
      state_version: req.stateVersion,
      job_id: req.jobId,
      penalty_ratio: p.penaltyRatio,
      express_multiplier: p.expressMultiplier,
      time_limit_ms: p.timeLimitMs,
      congestion_multiplier: p.congestionMultiplier,
      first_solution: p.firstSolution,
      riders: p.riders.map((r) => ({
        rider_id: r.riderId, lat: r.origin.lat, lng: r.origin.lng,
        capacity_kg: r.capacityKg, load_kg: r.loadKg, available_in_s: r.availableInS,
      })),
      stops: p.stops.map((s) => ({
        stop_id: s.stopId, order_id: s.orderId, type: s.type, lat: s.location.lat, lng: s.location.lng,
        weight_kg: s.weightKg, deadline_s: s.deadlineS, priority: s.priority, service_s: s.serviceS,
        forced_rider_id: s.forcedRiderId,
      })),
    };
    const res = await this.call<WireResponse>('/optimize', { method: 'POST', body: JSON.stringify(body) }, req.timeoutMs);
    if (res.status !== 'OK') throw new Error(`solver status ${res.status}`);
    return {
      jobId: res.job_id,
      stateVersion: res.state_version,
      plan: {
        routes: res.routes.map((r) => ({
          riderId: r.rider_id,
          stops: r.stops.map((s) => ({ stopId: s.stop_id, etaS: s.eta_s, lateS: s.late_s })),
        })),
        unassigned: res.unassigned,
        distanceM: res.total_distance_m,
        lateS: res.total_late_s,
        solveMs: res.solve_ms,
        matrixSource: res.matrix_source,
      },
    };
  }

  health() {
    return this.call<Record<string, unknown>>('/health', { method: 'GET' }, 3000);
  }

  getChaos() {
    return this.call<ChaosSettings>('/admin/chaos', { method: 'GET' }, 3000);
  }

  setChaos(cfg: ChaosSettings) {
    return this.call<ChaosSettings>('/admin/chaos', { method: 'POST', body: JSON.stringify(cfg) }, 3000);
  }
}
