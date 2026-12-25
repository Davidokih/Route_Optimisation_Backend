import { model, Schema } from 'mongoose';

import { withoutSecret } from '../../../shared/domain/account';
import type { RiderProfileRepository } from '../application/ports';
import { type RiderProfile, VEHICLE_TYPES } from '../domain/rider-profile';

/** `riders` collection - courier accounts with their fleet attributes. */
const RiderModel = model(
  'Rider',
  new Schema(
    {
      riderId: { type: String, required: true, unique: true },
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      phone: { type: String, trim: true },
      passwordHash: { type: String, required: true },
      vehicleType: { type: String, enum: VEHICLE_TYPES, default: 'MOTORCYCLE' },
      capacityKg: { type: Number, required: true, min: 1 },
      active: { type: Boolean, default: true },
      lastLoginAt: { type: Date, default: null },
    },
    { collection: 'riders', timestamps: true },
  ),
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toProfile = (d: any): RiderProfile => ({
  riderId: d.riderId,
  name: d.name,
  email: d.email,
  phone: d.phone,
  passwordHash: d.passwordHash,
  vehicleType: d.vehicleType,
  capacityKg: d.capacityKg,
  active: d.active,
  lastLoginAt: d.lastLoginAt ?? null,
  createdAt: d.createdAt,
});

export class MongoRiderProfileRepository implements RiderProfileRepository {
  async list() {
    return (await RiderModel.find().sort({ riderId: 1 }).lean()).map((d) => withoutSecret(toProfile(d)));
  }
  async get(riderId: string) {
    const d = await RiderModel.findOne({ riderId }).lean();
    return d ? toProfile(d) : null;
  }
  async findByEmail(email: string) {
    const d = await RiderModel.findOne({ email: email.toLowerCase() }).lean();
    return d ? toProfile(d) : null;
  }
  async create(p: Omit<RiderProfile, 'createdAt' | 'lastLoginAt'>) {
    return withoutSecret(toProfile((await RiderModel.create(p)).toObject()));
  }
  async update(riderId: string, patch: Partial<Omit<RiderProfile, 'riderId' | 'createdAt'>>) {
    const d = await RiderModel.findOneAndUpdate({ riderId }, patch, { new: true }).lean();
    return d ? withoutSecret(toProfile(d)) : null;
  }
  async delete(riderId: string) {
    return (await RiderModel.deleteOne({ riderId })).deletedCount === 1;
  }
  async lastRiderCode() {
    const last = await RiderModel.findOne().sort({ riderId: -1 }).lean();
    return last ? String(last.riderId) : null;
  }
}
