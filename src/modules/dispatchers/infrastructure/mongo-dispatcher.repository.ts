import mongoose, { model, Schema } from 'mongoose';

import { withoutSecret } from '../../../shared/domain/account';
import type { DispatcherRepository } from '../application/ports';
import { DISPATCH_ZONES, type Dispatcher, SHIFTS } from '../domain/dispatcher';

/** `dispatchers` collection - dispatch-desk staff accounts only. */
const DispatcherModel = model(
  'Dispatcher',
  new Schema(
    {
      staffCode: { type: String, required: true, unique: true },
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      phone: { type: String, trim: true },
      passwordHash: { type: String, required: true },
      zones: { type: [{ type: String, enum: DISPATCH_ZONES }], default: [] },
      shift: { type: String, enum: SHIFTS, default: 'MORNING' },
      active: { type: Boolean, default: true },
      lastLoginAt: { type: Date, default: null },
    },
    { collection: 'dispatchers', timestamps: true },
  ),
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toDispatcher = (d: any): Dispatcher => ({
  id: String(d._id),
  staffCode: d.staffCode,
  name: d.name,
  email: d.email,
  phone: d.phone,
  passwordHash: d.passwordHash,
  zones: d.zones ?? [],
  shift: d.shift,
  active: d.active,
  lastLoginAt: d.lastLoginAt ?? null,
  createdAt: d.createdAt,
});

export class MongoDispatcherRepository implements DispatcherRepository {
  async findByEmail(email: string) {
    const d = await DispatcherModel.findOne({ email: email.toLowerCase() }).lean();
    return d ? toDispatcher(d) : null;
  }
  async findById(id: string) {
    if (!mongoose.isValidObjectId(id)) return null;
    const d = await DispatcherModel.findById(id).lean();
    return d ? toDispatcher(d) : null;
  }
  async list() {
    return (await DispatcherModel.find().sort({ staffCode: 1 }).lean()).map((d) => withoutSecret(toDispatcher(d)));
  }
  async create(d: Omit<Dispatcher, 'id' | 'createdAt' | 'lastLoginAt'>) {
    return withoutSecret(toDispatcher((await DispatcherModel.create(d)).toObject()));
  }
  async update(id: string, patch: Partial<Omit<Dispatcher, 'id' | 'staffCode' | 'createdAt'>>) {
    if (!mongoose.isValidObjectId(id)) return null;
    const d = await DispatcherModel.findByIdAndUpdate(id, patch, { new: true }).lean();
    return d ? withoutSecret(toDispatcher(d)) : null;
  }
  async delete(id: string) {
    if (!mongoose.isValidObjectId(id)) return false;
    return (await DispatcherModel.deleteOne({ _id: id })).deletedCount === 1;
  }
  async lastStaffCode() {
    const last = await DispatcherModel.findOne().sort({ staffCode: -1 }).lean();
    return last ? String(last.staffCode) : null;
  }
}
