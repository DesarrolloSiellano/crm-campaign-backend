import { RoleCode } from './roles';

type Action = 'create' | 'read' | 'update' | 'delete';

export interface ModulePermission {
  module: string;
  permissions: Record<Action, RoleCode[]>;
}

/**
 * Matriz de autorización por módulo y acción.
 *
 * Reglas acordadas:
 *  - ADM: administrador, acceso total.
 *  - USR: staff operativo, lectura y escritura sobre los módulos operativos.
 *  - LDE: líder, solo lectura y datos propios (el scoping se hace en servicios).
 *
 * El `RolesGuard` resuelve el módulo por el nombre del controlador
 * (`CampaignsController` -> `campaigns`) y la acción por el método HTTP.
 * `isAdmin`/`isSuperAdmin` hacen bypass de la matriz.
 */
export const MODULE_PERMISSIONS: ModulePermission[] = [
  {
    module: 'campaigns',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'leaders',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'multilevel',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR', 'LDE'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'events',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR', 'LDE'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'population',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'digitalcard',
    permissions: {
      create: ['ADM'],
      read: ['ADM', 'USR'],
      update: ['ADM'],
      delete: ['ADM'],
    },
  },
  {
    module: 'dashboard',
    permissions: {
      create: ['ADM', 'USR'],
      read: ['ADM', 'USR', 'LDE'],
      update: ['ADM', 'USR'],
      delete: ['ADM', 'USR'],
    },
  },
  {
    module: 'reports',
    permissions: {
      create: ['ADM'],
      read: ['ADM'],
      update: ['ADM'],
      delete: ['ADM'],
    },
  },
  {
    module: 'usermanagement',
    permissions: {
      create: ['ADM'],
      read: ['ADM'],
      update: ['ADM'],
      delete: ['ADM'],
    },
  },
  {
    module: 'tenantconfig',
    permissions: {
      create: ['ADM'],
      read: ['ADM', 'USR', 'LDE'],
      update: ['ADM'],
      delete: ['ADM'],
    },
  },
];
