import { SetMetadata } from '@nestjs/common';
import { RoleCode } from '../constants/roles';

export const ROLES_KEY = 'roles';

/**
 * Restringe el endpoint a los roles indicados. Si no se usa, `RolesGuard`
 * aplica la matriz de `MODULE_PERMISSIONS` según el módulo/acción.
 */
export const Roles = (...roles: RoleCode[]) => SetMetadata(ROLES_KEY, roles);
