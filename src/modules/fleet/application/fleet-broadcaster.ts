import type { EventPublisher, Logger } from '../../../shared/application/ports';
import type { FleetStateRepository } from './ports';

/** Debounced full-fleet snapshot broadcast to dashboards (many mutations -> one push). */
export class FleetBroadcaster {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly fleet: FleetStateRepository,
    private readonly publisher: EventPublisher,
    private readonly logger: Logger,
    private readonly debounceMs = 250,
  ) {}

  schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  async flush(): Promise<void> {
    try {
      const snap = await this.fleet.snapshot();
      this.publisher.toDashboards({ type: 'fleet:snapshot', payload: snap });
    } catch (err) {
      this.logger.error('fleet broadcast failed', { err: String(err) });
    }
  }

  pushRoute(riderId: string, route: unknown, lockedStopId: string | null): void {
    this.publisher.toRider(riderId, 'route:update', { route, lockedStopId });
  }
}
