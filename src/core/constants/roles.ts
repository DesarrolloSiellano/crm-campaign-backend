export const ROLES = {
  ADM: 'ADM',
  USR: 'USR',
  LDE: 'LDE',
} as const;

export type RoleCode = (typeof ROLES)[keyof typeof ROLES];

export interface RoleDefinition {
  name: string;
  codeRol: RoleCode;
  permissions: Array<{ name: string; action: string; isActive: boolean }>;
}

const fullPermissions = [
  { name: 'Crear', action: 'create', isActive: true },
  { name: 'Buscar', action: 'read', isActive: true },
  { name: 'Editar', action: 'update', isActive: true },
  { name: 'Eliminar', action: 'delete', isActive: true },
];

const readPermissions = [{ name: 'Buscar', action: 'read', isActive: true }];

/**
 * Definiciones locales de roles para usuarios que viven en la base del CRM.
 * La autoridad de roles/permisos de auth-ms sigue aplicando a sus usuarios.
 */
export const ROLE_DEFINITIONS: Record<RoleCode, RoleDefinition> = {
  ADM: {
    name: 'Administrador',
    codeRol: ROLES.ADM,
    permissions: fullPermissions,
  },
  USR: {
    name: 'Usuario Básico',
    codeRol: ROLES.USR,
    permissions: fullPermissions,
  },
  LDE: {
    name: 'Líder',
    codeRol: ROLES.LDE,
    permissions: readPermissions,
  },
};

export function resolveRoleDefinitions(roles: unknown): RoleDefinition[] {
  const list = Array.isArray(roles) ? roles : roles ? [roles] : [];
  const codes = Array.from(
    new Set(
      list
        .map((role: any) => {
          if (typeof role === 'string') return role;
          if (role && typeof role === 'object') {
            return role.codeRol || role.code || role.name || '';
          }
          return '';
        })
        .map((code: string) => String(code).trim().toUpperCase())
        .filter(Boolean),
    ),
  );

  return codes
    .map((code) => ROLE_DEFINITIONS[code as RoleCode])
    .filter((role): role is RoleDefinition => !!role);
}
