import mongoose, { model, Schema } from 'mongoose';

import { withoutSecret } from '../../../shared/domain/account';
import type { AdminRepository } from '../application/ports';
import type { Admin } from '../domain/admin';

/** `admins` collection - administrator accounts only. */
const AdminModel = model(
  'Admin',
  new Schema(
    {
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      phone: { type: String, trim: true },
      passwordHash: { type: String, required: true },
      isSuperAdmin: { type: Boolean, default: false },
      active: { type: Boolean, default: true },
      lastLoginAt: { type: Date, default: null },
      createdBy: { type: String, default: null },
    },
    { collection: 'admins', timestamps: true },
  ),
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toAdmin = (d: any): Admin => ({
  id: String(d._id),
  name: d.name,
  email: d.email,
  phone: d.phone,
  passwordHash: d.passwordHash,
  isSuperAdmin: !!d.isSuperAdmin,
  active: d.active,
  lastLoginAt: d.lastLoginAt ?? null,
  createdBy: d.createdBy ?? null,
  createdAt: d.createdAt,
});

export class MongoAdminRepository implements AdminRepository {
  async findByEmail(email: string) {
    const d = await AdminModel.findOne({ email: email.toLowerCase() }).lean();
    return d ? toAdmin(d) : null;
  }
  async findById(id: string) {
    if (!mongoose.isValidObjectId(id)) return null;
    const d = await AdminModel.findById(id).lean();
    return d ? toAdmin(d) : null;
  }
  async list() {
    return (await AdminModel.find().sort({ createdAt: 1 }).lean()).map((d) => withoutSecret(toAdmin(d)));
  }
  async create(a: Omit<Admin, 'id' | 'createdAt' | 'lastLoginAt'>) {
    return withoutSecret(toAdmin((await AdminModel.create(a)).toObject()));
  }
  async update(id: string, patch: Partial<Omit<Admin, 'id' | 'createdAt'>>) {
    if (!mongoose.isValidObjectId(id)) return null;
    const d = await AdminModel.findByIdAndUpdate(id, patch, { new: true }).lean();
    return d ? withoutSecret(toAdmin(d)) : null;
  }
  async delete(id: string) {
    if (!mongoose.isValidObjectId(id)) return false;
    return (await AdminModel.deleteOne({ _id: id })).deletedCount === 1;
  }
  count() {
    return AdminModel.countDocuments();
  }
  countActiveSuperAdmins() {
    return AdminModel.countDocuments({ isSuperAdmin: true, active: true });
  }
}
