import type { AuthenticatedUser } from '../../../shared/application/ports';
import type { AuditService } from '../../audit';
import type { CircuitBreaker } from '../domain/circuit-breaker';
import type { ChaosSettings, SolverAdminGateway, SolverRunRepository } from './ports';

/** Admin controls over the Route_calculator dependency: breaker, chaos, run history. */
export class ResilienceUseCases {
  constructor(
    private readonly breaker: CircuitBreaker,
    private readonly solverAdmin: SolverAdminGateway,
    private readonly runs: SolverRunRepository,
    private readonly audit: AuditService,
  ) {}

  circuit() {
    return this.breaker.snapshot();
  }

  async circuitAction(actor: AuthenticatedUser, action: 'reset' | 'trip') {
    if (action === 'reset') this.breaker.reset();
    else this.breaker.forceOpen(`forced open by ${actor.email}`);
    await this.audit.record(actor, `circuit.${action}`, 'route-calculator');
    return this.breaker.snapshot();
  }

  solverHealth() {
    return this.solverAdmin.health();
  }

  getChaos() {
    return this.solverAdmin.getChaos();
  }

  async setChaos(actor: AuthenticatedUser, cfg: ChaosSettings) {
    const res = await this.solverAdmin.setChaos(cfg);
    await this.audit.record(actor, 'chaos.update', 'route-calculator', { ...cfg });
    return res;
  }

  async solverRuns(limit: number, outcome?: string) {
    const [runs, summary] = await Promise.all([this.runs.list(limit, outcome), this.runs.summary()]);
    return { runs, summary };
  }
}
