import { model, Schema } from 'mongoose';

import type { SolverRunRepository } from '../application/ports';
import type { SolverRun } from '../domain/solver-run';

const SolverRunModel = model(
  'SolverRun',
  new Schema(
    {
      jobId: { type: String, index: true },
      strategy: String,
      trigger: String,
      stateVersion: Number,
      outcome: { type: String, index: true },
      engine: String,
      fallbackReason: String,
      latencyMs: Number,
      solveMs: Number,
      matrixSource: String,
      riders: Number,
      stops: Number,
      unassigned: Number,
      distanceM: Number,
      lateS: Number,
      createdAt: { type: Date, index: true },
    },
    { collection: 'solver_runs' },
  ),
);

export class MongoSolverRunRepository implements SolverRunRepository {
  async record(run: SolverRun) {
    await SolverRunModel.create(run);
  }
  async list(limit: number, outcome?: string) {
    const docs = await SolverRunModel.find(outcome ? { outcome } : {}).sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(({ _id, __v, ...rest }) => rest as unknown as SolverRun);
  }
  async summary() {
    const rows = await SolverRunModel.aggregate([{ $group: { _id: '$outcome', n: { $sum: 1 } } }]);
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }
}
