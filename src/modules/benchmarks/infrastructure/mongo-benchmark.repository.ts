import { model, Schema } from 'mongoose';

import type { BenchmarkRepository } from '../application/ports';
import type { BenchmarkLog } from '../domain/benchmark-log';

const BenchmarkLogModel = model(
  'BenchmarkLog',
  new Schema(
    {
      runId: { type: String, required: true, unique: true },
      strategyType: String,
      riderCount: Number,
      orderCount: Number,
      totalVktKm: Number,
      slaPct: Number,
      p99LoopLagMs: Number,
      p95CycleMs: Number,
      staleRejects: Number,
      fallbacks: Number,
      durationS: Number,
      notes: String,
      createdAt: { type: Date, index: true },
    },
    { collection: 'benchmark_logs' },
  ),
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toLog = ({ _id, __v, ...rest }: any): BenchmarkLog => rest as BenchmarkLog;

export class MongoBenchmarkRepository implements BenchmarkRepository {
  async record(log: BenchmarkLog) {
    return toLog((await BenchmarkLogModel.create(log)).toObject());
  }
  async list() {
    return (await BenchmarkLogModel.find().sort({ createdAt: -1 }).lean()).map(toLog);
  }
  async delete(runId: string) {
    return (await BenchmarkLogModel.deleteOne({ runId })).deletedCount === 1;
  }
}
