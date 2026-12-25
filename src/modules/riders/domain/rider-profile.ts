export type VehicleType = 'MOTORCYCLE' | 'VAN' | 'BICYCLE';
export const VEHICLE_TYPES: VehicleType[] = ['MOTORCYCLE', 'VAN', 'BICYCLE'];

/**
 * A registered courier, stored in its own `riders` collection. It carries the
 * rider-app login together with fleet attributes (vehicle, parcel capacity) that
 * admins and dispatchers do not have. Live GPS/route state lives in Redis.
 */
export interface RiderProfile {
  riderId: string; // R-001
  name: string;
  email: string;
  phone?: string;
  passwordHash: string;
  vehicleType: VehicleType;
  capacityKg: number;
  active: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export type PublicRiderProfile = Omit<RiderProfile, 'passwordHash'>;

/** Default parcel capacity by vehicle class (kg). */
export const DEFAULT_CAPACITY_KG: Record<VehicleType, number> = { BICYCLE: 10, MOTORCYCLE: 25, VAN: 120 };
