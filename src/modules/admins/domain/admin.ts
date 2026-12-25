/**
 * Platform administrator. Stored in its own `admins` collection - it shares no
 * schema with dispatchers or riders and has no operational (fleet) fields.
 */
export interface Admin {
  id: string;
  name: string;
  email: string;
  phone?: string;
  passwordHash: string;
  /** Super admins may create, edit and remove other administrators. */
  isSuperAdmin: boolean;
  active: boolean;
  lastLoginAt: Date | null;
  createdBy: string | null; // admin id, null for the bootstrap account
  createdAt: Date;
}

export type PublicAdmin = Omit<Admin, 'passwordHash'>;

export interface AdminActor {
  sub: string;
  isSuperAdmin?: boolean;
}

/** Only super admins manage administrator accounts. */
export function canManageAdmins(actor: AdminActor): boolean {
  return actor.isSuperAdmin === true;
}

/** An admin may not deactivate, demote or delete their own account. */
export function isSelfLockout(actorId: string, targetId: string, patch: { active?: boolean; isSuperAdmin?: boolean }): boolean {
  return actorId === targetId && (patch.active === false || patch.isSuperAdmin === false);
}

/** The platform must always keep at least one active super admin. */
export function wouldRemoveLastSuperAdmin(
  target: Pick<Admin, 'isSuperAdmin' | 'active'>,
  patch: { active?: boolean; isSuperAdmin?: boolean } | 'delete',
  activeSuperAdmins: number,
): boolean {
  if (!target.isSuperAdmin || !target.active || activeSuperAdmins > 1) return false;
  return patch === 'delete' || patch.active === false || patch.isSuperAdmin === false;
}
