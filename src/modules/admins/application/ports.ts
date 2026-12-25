import type { Admin, PublicAdmin } from '../domain/admin';

export interface AdminRepository {
  findByEmail(email: string): Promise<Admin | null>;
  findById(id: string): Promise<Admin | null>;
  list(): Promise<PublicAdmin[]>;
  create(a: Omit<Admin, 'id' | 'createdAt' | 'lastLoginAt'>): Promise<PublicAdmin>;
  update(id: string, patch: Partial<Omit<Admin, 'id' | 'createdAt'>>): Promise<PublicAdmin | null>;
  delete(id: string): Promise<boolean>;
  count(): Promise<number>;
  countActiveSuperAdmins(): Promise<number>;
}
