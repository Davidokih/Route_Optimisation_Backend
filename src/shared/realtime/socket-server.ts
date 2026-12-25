import type { Server as HttpServer } from 'node:http';

import { type Namespace, Server, type Socket } from 'socket.io';
import { ZodError } from 'zod';

import type { AuthenticatedUser, EventPublisher, Logger, RealtimeEvent, TokenVerifier } from '../application/ports';

export type SocketAck = (res: { ok: boolean; error?: string; data?: unknown }) => void;
export type ConnectionHandler = (socket: Socket, user: AuthenticatedUser) => void | Promise<void>;

export function socketErrorMessage(err: unknown): string {
  if (err instanceof ZodError) return err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  return (err as Error).message;
}

/**
 * Shared Socket.io server with two authenticated namespaces:
 *   /riders    - rider apps & simulator (handlers registered by the tracking module)
 *   /dashboard - dispatcher + admin UIs (handlers registered by fleet / monitoring)
 * Implements the EventPublisher port so modules can push events without knowing Socket.io.
 */
export class SocketServer implements EventPublisher {
  readonly io: Server;
  private readonly riders: Namespace;
  private readonly dashboards: Namespace;

  constructor(server: HttpServer, corsOrigins: string[], tokens: TokenVerifier, private readonly logger: Logger) {
    this.io = new Server(server, { cors: { origin: corsOrigins }, pingInterval: 10_000, pingTimeout: 8_000 });
    this.riders = this.io.of('/riders');
    this.dashboards = this.io.of('/dashboard');
    for (const ns of [this.riders, this.dashboards]) {
      ns.use((socket, next) => {
        try {
          socket.data.user = tokens.verify((socket.handshake.auth?.token as string) ?? '');
          next();
        } catch {
          this.logger.warn('socket: connection rejected (invalid token)', { namespace: ns.name, ip: socket.handshake.address });
          next(new Error('unauthorized'));
        }
      });
      ns.on('connection', (socket) => {
        const u = socket.data.user as AuthenticatedUser;
        this.logger.info('socket: connected', { namespace: ns.name, socketId: socket.id, role: u.role, who: u.riderId ?? u.staffCode ?? u.email });
        socket.on('disconnect', (reason) =>
          this.logger.info('socket: disconnected', { namespace: ns.name, socketId: socket.id, who: u.riderId ?? u.staffCode ?? u.email, reason }),
        );
      });
    }
  }

  onRiderConnection(handler: ConnectionHandler): void {
    this.riders.on('connection', (socket) => {
      const user = socket.data.user as AuthenticatedUser;
      if (user.role !== 'RIDER' || !user.riderId) {
        this.logger.warn('socket: non-rider account tried the /riders namespace', { role: user.role, email: user.email });
        return void socket.disconnect(true);
      }
      Promise.resolve(handler(socket, user)).catch((err) => this.logger.error('socket: rider connection handler failed', { riderId: user.riderId, err }));
    });
  }

  onDashboardConnection(handler: ConnectionHandler): void {
    this.dashboards.on('connection', (socket) => {
      const user = socket.data.user as AuthenticatedUser;
      if (user.role !== 'ADMIN' && user.role !== 'DISPATCHER') {
        this.logger.warn('socket: rider account tried the /dashboard namespace', { email: user.email });
        return void socket.disconnect(true);
      }
      Promise.resolve(handler(socket, user)).catch((err) => this.logger.error('socket: dashboard connection handler failed', { email: user.email, err }));
    });
  }

  async riderSocketCount(riderId: string): Promise<number> {
    return (await this.riders.in(`rider:${riderId}`).fetchSockets()).length;
  }

  toDashboards(event: RealtimeEvent): void {
    this.dashboards.emit(event.type, event.payload);
  }

  toRider(riderId: string, event: string, payload: unknown): void {
    this.riders.to(`rider:${riderId}`).emit(event, payload);
  }

  connectionCounts() {
    return { riders: this.riders.sockets.size, dashboards: this.dashboards.sockets.size };
  }
}
