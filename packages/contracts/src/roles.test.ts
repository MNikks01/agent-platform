import { describe, expect, it } from 'vitest';
import { canManageRole, PERMISSIONS, roleHasPermission, ROLES } from './roles.ts';

describe('role permissions', () => {
  it('grants exactly the documented matrix', () => {
    const matrix = Object.fromEntries(
      ROLES.map((role) => [role, PERMISSIONS.filter((p) => roleHasPermission(role, p))]),
    );
    expect(matrix).toEqual({
      OWNER: [...PERMISSIONS],
      ADMIN: PERMISSIONS.filter(
        (permission) => permission !== 'workspace:delete' && permission !== 'workspace:export',
      ),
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
      VIEWER: [
        'workspace:read',
        'member:read',
        'execution:read',
        'approval:read',
        'integration:read',
      ],
    });
  });

  it('lets only owners manage owners', () => {
    expect(canManageRole('OWNER', 'OWNER')).toBe(true);
    expect(canManageRole('ADMIN', 'OWNER')).toBe(false);
    expect(canManageRole('ADMIN', 'ADMIN')).toBe(true);
    expect(canManageRole('ENGINEER', 'VIEWER')).toBe(false);
  });
});
