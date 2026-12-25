import { model, Schema } from 'mongoose';

import type { Order } from '../../fleet';
import type { OrderHistoryRepository } from '../application/ports';

const point = { lat: { type: Number, required: true }, lng: { type: Number, required: true } };

const OrderHistoryModel = model(
  'OrderHistory',
  new Schema(
    {
      orderId: { type: String, required: true, unique: true },
      pickup: point,
      dropoff: point,
      pickupAddress: String,
      dropoffAddress: String,
      customerName: String,
      weightKg: Number,
      priority: { type: String, enum: ['EXPRESS', 'STANDARD'] },
      status: { type: String, index: true },
      riderId: String,
      createdAt: Number,
      slaDeadline: Number,
      pickedUpAt: Number,
      completedAt: { type: Number, index: true },
      lateSeconds: Number,
      createdBy: { id: { type: String, index: true }, name: String, role: String, staffCode: String },
    },
    { collection: 'order_history' },
  ),
);

export class MongoOrderHistoryRepository implements OrderHistoryRepository {
  async archive(o: Order) {
    const { id, optimized: _o, ...rest } = o;
    await OrderHistoryModel.updateOne({ orderId: id }, { $set: { orderId: id, ...rest } }, { upsert: true });
  }
  async list({ status, limit }: { status?: string; limit: number }) {
    const docs = await OrderHistoryModel.find(status ? { status } : {}).sort({ completedAt: -1 }).limit(limit).lean();
    return docs.map(({ _id, __v, orderId, ...rest }) => ({ id: orderId, optimized: true, ...rest }) as unknown as Order);
  }
  async stats() {
    const [completed, onTime, cancelled] = await Promise.all([
      OrderHistoryModel.countDocuments({ status: 'COMPLETED' }),
      OrderHistoryModel.countDocuments({ status: 'COMPLETED', lateSeconds: 0 }),
      OrderHistoryModel.countDocuments({ status: 'CANCELLED' }),
    ]);
    return { completed, onTime, cancelled };
  }
  async clear() {
    await OrderHistoryModel.deleteMany({});
  }
}
