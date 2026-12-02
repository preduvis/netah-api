import { Admin } from 'src/admins/entities/admin.entity';
import { DEFAULT_ADMIN_PERMISSIONS, DisputePermission } from './dispute.enums';

// Mirrors SuperAdminGuard, which is also keyed on this email.
const SUPER_ADMIN_EMAIL = 'davidalademerin@gmail.com';

/**
 * Effective permission list for an admin. There is no role system yet, so:
 * an explicit `Admin.permissions` list wins; otherwise every admin gets the
 * default set, and the super admin additionally gets `resolve_escalated`.
 */
export function effectivePermissions(admin: Admin): string[] {
  if (admin.permissions && admin.permissions.length) return admin.permissions;
  if (admin.email === SUPER_ADMIN_EMAIL)
    return Object.values(DisputePermission);
  return [...DEFAULT_ADMIN_PERMISSIONS];
}

export function hasPermission(admin: Admin, p: DisputePermission): boolean {
  return effectivePermissions(admin).includes(p);
}
