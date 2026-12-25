import type { SocketServer } from '../../../shared/realtime/socket-server';
import type { FleetStateRepository } from '../application/ports';

/** Every dashboard receives the full fleet snapshot as soon as it connects. */
export function registerFleetSocket(sockets: SocketServer, fleet: FleetStateRepository): void {
  sockets.onDashboardConnection(async (socket) => {
    socket.emit('fleet:snapshot', await fleet.snapshot());
  });
}
