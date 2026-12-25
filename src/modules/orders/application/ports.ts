import type { Order } from '../../fleet';

/** Long-term store for completed / cancelled orders. */
export interface OrderHistoryRepository {
  archive(order: Order): Promise<void>;
  list(filter: { status?: string; limit: number }): Promise<Order[]>;
  stats(): Promise<{ completed: number; onTime: number; cancelled: number }>;
  clear(): Promise<void>;
}
