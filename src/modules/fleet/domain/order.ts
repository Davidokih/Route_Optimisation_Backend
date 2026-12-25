import type { Coordinate } from '../../../shared/domain/geo';

export type Priority = 'EXPRESS' | 'STANDARD';
export type OrderStatus = 'PENDING' | 'ASSIGNED' | 'IN_TRANSIT' | 'COMPLETED' | 'CANCELLED';
export type StopType = 'PICKUP' | 'DROPOFF';

/** Who placed the order: a dispatcher (staff code D-xxx) or an administrator. */
export interface OrderCreator {
  id: string;
  name: string;
  role: 'ADMIN' | 'DISPATCHER';
  staffCode?: string | null;
}

export interface Order {
  id: string;
  pickup: Coordinate;
  dropoff: Coordinate;
  pickupAddress?: string;
  dropoffAddress?: string;
  customerName?: string;
  weightKg: number;
  priority: Priority;
  status: OrderStatus;
  riderId: string | null;
  createdAt: number; // epoch ms
  slaDeadline: number; // epoch ms
  pickedUpAt?: number;
  completedAt?: number;
  lateSeconds?: number;
  /** Set once the order has been included in a global optimization cycle. */
  optimized: boolean;
  createdBy?: OrderCreator;
}

export const OPEN_STATUSES: OrderStatus[] = ['PENDING', 'ASSIGNED', 'IN_TRANSIT'];

export function isOpen(o: Order): boolean {
  return OPEN_STATUSES.includes(o.status);
}

export function stopId(orderId: string, type: StopType): string {
  return `${orderId}:${type === 'PICKUP' ? 'P' : 'D'}`;
}

export function parseStopId(id: string): { orderId: string; type: StopType } {
  const idx = id.lastIndexOf(':');
  return { orderId: id.slice(0, idx), type: id.slice(idx + 1) === 'P' ? 'PICKUP' : 'DROPOFF' };
}
