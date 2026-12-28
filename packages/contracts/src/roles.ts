export const ROLES = ['OWNER', 'ADMIN', 'ENGINEER', 'SECURITY_ANALYST', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'workspace:read',
  'workspace:update',
  'workspace:delete',
  'member:read',
  'member:manage',
  'audit:read',
  'execution:read',
  'execution:run',
  'approval:read',
  'approval:decide',
  'integration:read',
  'integration:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  ADMIN: PERMISSIONS.filter((permission) => permission !== 'workspace:delete'),
  ENGINEER: [
    'workspace:read',
    'member:read',
    'execution:read',
    'execution:run',
    'approval:read',
    'integration:read',
  ],
  SECURITY_ANALYST: [
    'workspace:read',
    'member:read',
    'audit:read',
    'execution:read',
    'execution:run',
    'approval:read',
    'integration:read',
  ],
  VIEWER: ['workspace:read', 'member:read', 'execution:read', 'approval:read', 'integration:read'],
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Only an owner may create, change or remove an owner. */
export function canManageRole(actor: Role, target: Role): boolean {
  return roleHasPermission(actor, 'member:manage') && (target !== 'OWNER' || actor === 'OWNER');
}
