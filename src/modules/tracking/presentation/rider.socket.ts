import { z } from 'zod';

import type { Logger } from '../../../shared/application/ports';
import { type SocketAck, socketErrorMessage, type SocketServer } from '../../../shared/realtime/socket-server';
import type { TrackingUseCases } from '../application/tracking.use-cases';

export const telemetrySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(200).default(0),
  heading: z.number().min(0).max(360).default(0),
});

export const stopArrivalSchema = z.object({ stopId: z.string().min(3) });

/**
 * /riders namespace (FR1): rider apps and the simulator stream GPS every 3 s,
 * report stop arrivals and receive route pushes.
 */
export function registerRiderSocket(sockets: SocketServer, tracking: TrackingUseCases, logger: Logger): void {
  sockets.onRiderConnection(async (socket, user) => {
    const riderId = user.riderId!;
    await socket.join(`rider:${riderId}`);

    // listeners first, so messages sent right after connecting are not lost
    socket.on('telemetry', async (payload: unknown, ack?: SocketAck) => {
      try {
        await tracking.ingestTelemetry(riderId, telemetrySchema.parse(payload));
        ack?.({ ok: true });
      } catch (err) {
        logger.warn('socket: telemetry rejected', { riderId, error: socketErrorMessage(err) });
        ack?.({ ok: false, error: socketErrorMessage(err) });
      }
    });

    socket.on('stop:arrived', async (payload: unknown, ack?: SocketAck) => {
      try {
        const { stopId } = stopArrivalSchema.parse(payload);
        const state = await tracking.arriveAtStop(riderId, stopId);
        ack?.({ ok: true, data: { route: state.route, lockedStopId: state.lockedStopId } });
      } catch (err) {
        logger.warn('socket: stop arrival rejected', { riderId, payload, error: socketErrorMessage(err) });
        ack?.({ ok: false, error: socketErrorMessage(err) });
      }
    });

    const { lat, lng } = (socket.handshake.auth ?? {}) as { lat?: number; lng?: number };
    try {
      const at = typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : undefined;
      const state = await tracking.goOnline(riderId, at);
      socket.emit('route:update', { route: state.route, lockedStopId: state.lockedStopId });
    } catch (err) {
      logger.warn('rider: could not go online', { riderId, error: socketErrorMessage(err) });
      socket.emit('error:fatal', socketErrorMessage(err));
      socket.disconnect(true);
      return;
    }

    socket.on('disconnect', async () => {
      if ((await sockets.riderSocketCount(riderId)) === 0) {
        tracking.goOffline(riderId).catch((err) => logger.error('rider: failed to mark offline', { riderId, err }));
      }
    });
  });
}
