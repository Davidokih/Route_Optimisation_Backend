/** Lagos commercial zones a dispatcher is responsible for (thesis section 3.7 clusters). */
export type DispatchZone = 'VICTORIA_ISLAND' | 'IKEJA' | 'LEKKI' | 'YABA' | 'SURULERE' | 'MAINLAND_OTHER' | 'ISLAND_OTHER';
export const DISPATCH_ZONES: DispatchZone[] = ['VICTORIA_ISLAND', 'IKEJA', 'LEKKI', 'YABA', 'SURULERE', 'MAINLAND_OTHER', 'ISLAND_OTHER'];

export type Shift = 'MORNING' | 'AFTERNOON' | 'NIGHT';
export const SHIFTS: Shift[] = ['MORNING', 'AFTERNOON', 'NIGHT'];

/**
 * Dispatch-desk operator. Stored in its own `dispatchers` collection with
 * operational fields (staff code, zones, shift) that admins and riders do not have.
 */
export interface Dispatcher {
  id: string;
  staffCode: string; // D-001
  name: string;
  email: string;
  phone?: string;
  passwordHash: string;
  zones: DispatchZone[];
  shift: Shift;
  active: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export type PublicDispatcher = Omit<Dispatcher, 'passwordHash'>;
