import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { MODULE_PERMISSIONS } from '../constants/module-permissions';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

const HTTP_METHOD_TO_ACTION: Record<string, string> = {
  POST: 'create',
  GET: 'read',
  PUT: 'update',
  DELETE: 'delete',
  PATCH: 'update',
};

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user: JwtPayload = request.user;

    if (!user) {
      throw new ForbiddenException('Usuario no autenticado');
    }

    // Administradores y superadmins tienen acceso total.
    if (user.isAdmin || user.isSuperAdmin) {
      return true;
    }

    const userRoles = this.extractRoleCodes(user);
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredRoles && requiredRoles.length > 0) {
      const hasRequiredRole = requiredRoles.some((role) =>
        userRoles.includes(String(role).toUpperCase()),
      );

      if (!hasRequiredRole) {
        this.logger.warn(
          `ACCESO DENEGADO (roles) | ${request.method} ${request.url} | Requeridos: [${requiredRoles.join(', ')}] | Usuario: [${userRoles.join(', ')}]`,
        );
        throw new ForbiddenException(
          'No tiene permisos para realizar esta acción',
        );
      }
      return true;
    }

    const action = HTTP_METHOD_TO_ACTION[request.method] || 'read';
    const controllerName = this.getControllerName(context);
    const moduleConfig = MODULE_PERMISSIONS.find(
      (m) => m.module === controllerName,
    );

    if (moduleConfig) {
      const allowedRoles =
        moduleConfig.permissions[
          action as keyof typeof moduleConfig.permissions
        ] || [];
      const hasModuleRole = userRoles.some((role) =>
        allowedRoles.includes(role as any),
      );

      if (hasModuleRole) {
        return true;
      }

      this.logger.warn(
        `ACCESO DENEGADO (módulo) | ${request.method} ${request.url} | Acción: ${action} | Módulo: ${controllerName} | Permitidos: [${allowedRoles.join(', ')}] | Usuario: [${userRoles.join(', ')}]`,
      );
      throw new ForbiddenException(
        `No tiene permiso de ${action} en el módulo ${controllerName}`,
      );
    }

    // Módulos sin matriz: se aceptan permisos generales o de rol.
    if (this.hasGeneralPermission(user, action)) {
      return true;
    }
    if (this.hasRolePermission(user, action)) {
      return true;
    }

    this.logger.warn(
      `ACCESO DENEGADO (sin permiso) | ${request.method} ${request.url} | Acción: ${action} | Módulo: ${controllerName} | Usuario: [${userRoles.join(', ')}]`,
    );
    throw new ForbiddenException(
      `No tiene permiso de ${action} en el módulo ${controllerName}`,
    );
  }

  private extractRoleCodes(user: JwtPayload): string[] {
    return Array.from(
      new Set(
        (user.roles || [])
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
  }

  private hasGeneralPermission(user: JwtPayload, action: string): boolean {
    const generalPerms = user.permissions || [];
    return generalPerms.some((permission: any) => {
      if (typeof permission === 'string') {
        const key = permission.includes(':')
          ? permission.split(':').pop()
          : permission;
        return key === action || key === 'true';
      }
      return (
        permission?.isActive !== false &&
        (permission?.action === action || permission?.action === 'true')
      );
    });
  }

  private hasRolePermission(user: JwtPayload, action: string): boolean {
    const roles = user.roles || [];
    return roles.some((role: any) => {
      if (!role || typeof role !== 'object') return false;
      const permissions = Array.isArray(role.permissions)
        ? role.permissions
        : [];
      return permissions.some(
        (permission: any) =>
          permission?.isActive !== false &&
          (permission?.action === action || permission?.action === 'true'),
      );
    });
  }

  private getControllerName(context: ExecutionContext): string {
    const className = context.getClass().name;
    return className.replace('Controller', '').toLowerCase();
  }
}
