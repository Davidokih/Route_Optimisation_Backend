import type { Dispatcher, PublicDispatcher } from '../domain/dispatcher';

export interface DispatcherRepository {
  findByEmail(email: string): Promise<Dispatcher | null>;
  findById(id: string): Promise<Dispatcher | null>;
  list(): Promise<PublicDispatcher[]>;
  create(d: Omit<Dispatcher, 'id' | 'createdAt' | 'lastLoginAt'>): Promise<PublicDispatcher>;
  update(id: string, patch: Partial<Omit<Dispatcher, 'id' | 'staffCode' | 'createdAt'>>): Promise<PublicDispatcher | null>;
  delete(id: string): Promise<boolean>;
  lastStaffCode(): Promise<string | null>;
}
