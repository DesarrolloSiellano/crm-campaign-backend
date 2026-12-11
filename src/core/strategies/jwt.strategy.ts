import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { UsersService } from '../../users/users.service';

interface SessionCacheEntry {
  active: boolean;
  expiresAt: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger('JwtStrategy');
  private readonly sessionCache = new Map<string, SessionCacheEntry>();
  private readonly sessionTtlMs: number;
  private readonly rpcTimeoutMs: number;

  constructor(
    private readonly configService: ConfigService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    private readonly usersService: UsersService,
  ) {
    const secret = configService.get<string>('JWT_SECRET');
    if (!secret) {
      throw new Error('JWT_SECRET no está configurada');
    }

    super({
      secretOrKey: secret,
      algorithms: ['HS256'],
      issuer: configService.get<string>('JWT_ISSUER', 'bponet-auth'),
      audience: configService.get<string>('JWT_AUDIENCE', 'bponet-apps'),
      passReqToCallback: true,
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
    });

    const ttl = Number(
      configService.get<string | number>('AUTH_VALIDATION_TTL_MS'),
    );
    this.sessionTtlMs = Number.isFinite(ttl) && ttl >= 0 ? ttl : 15_000;

    const rpcTimeout = Number(
      configService.get<string | number>('AUTH_VALIDATION_RPC_TIMEOUT_MS'),
    );
    this.rpcTimeoutMs =
      Number.isFinite(rpcTimeout) && rpcTimeout > 0 ? rpcTimeout : 3_000;
  }

  async validate(req: any, payload: JwtPayload): Promise<any> {
    if (!payload?._id) {
      throw new UnauthorizedException('Token no válido');
    }
    if (payload.isActived === false) {
      throw new UnauthorizedException({
        message: 'Usuario inactivo, contacte al administrador',
        code: 'USER_INACTIVE',
      });
    }

    if (payload.authSource === 'local') {
      return this.validateLocalUser(payload);
    }

    return this.validateAuthMsUser(req, payload);
  }

  private async validateLocalUser(payload: JwtPayload): Promise<any> {
    let user: any;
    try {
      user = await this.usersService.findByIdForAuth(String(payload._id));
    } catch {
      throw new UnauthorizedException('Token no válido');
    }

    await this.usersService.assertCanLogin(user);
    this.assertTrialValid(user);

    const jti = payload.jti;
    if (
      !jti ||
      !Array.isArray(user.refreshTokenIds) ||
      !user.refreshTokenIds.includes(jti)
    ) {
      throw new UnauthorizedException({
        message: 'Sesión revocada o expirada',
        code: 'SESSION_REVOKED',
      });
    }

    const userObject = user.toObject ? user.toObject() : { ...user };
    delete userObject.password;

    return {
      ...userObject,
      authSource: 'local',
    };
  }

  private async validateAuthMsUser(
    req: any,
    payload: JwtPayload,
  ): Promise<any> {
    const sid = payload.sid;
    if (!sid) {
      throw new UnauthorizedException({
        message: 'Sesión no válida',
        code: 'SESSION_INVALID',
      });
    }

    if (!payload.isSuperAdmin && (!payload.tenantId || !payload.company)) {
      throw new UnauthorizedException({
        message: 'El token no incluye la identidad de empresa',
        code: 'TENANT_IDENTITY_REQUIRED',
      });
    }

    this.assertTrialValid(payload);

    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException('Token no válido');
    }
    await this.assertSessionActive(sid, token);

    return {
      ...payload,
      // Normaliza los claims compactos de auth-ms a la estructura que esperan
      // RolesGuard y los servicios del proyecto.
      roles: this.normalizeRoles(payload.roles),
      permissions: this.normalizePermissions(payload.permissions),
      authSource: 'microservice',
    };
  }

  private assertTrialValid(payload: JwtPayload): void {
    if (payload.isSuperAdmin) return;
    if (
      payload.isTrial &&
      payload.trialEndsAt &&
      new Date(payload.trialEndsAt).getTime() <= Date.now()
    ) {
      throw new ForbiddenException({
        message: 'Tu período de prueba ha expirado. Contacta al administrador.',
        code: 'TRIAL_EXPIRED',
      });
    }
  }

  private extractToken(req: any): string | undefined {
    const header = req?.headers?.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice(7);
    }
    return undefined;
  }

  private async assertSessionActive(sid: string, token: string): Promise<void> {
    const cached = this.sessionCache.get(sid);
    if (cached && cached.expiresAt > Date.now()) {
      if (!cached.active) {
        throw new UnauthorizedException({
          message: 'Sesión revocada o expirada',
          code: 'SESSION_REVOKED',
        });
      }
      return;
    }

    const serviceKey = this.configService.get<string>('SERVICE_API_KEY');
    if (!serviceKey) {
      throw new UnauthorizedException({
        message: 'No se pudo validar la sesión',
        code: 'AUTH_VALIDATION_UNAVAILABLE',
      });
    }

    try {
      const response: any = await firstValueFrom(
        this.userClient
          .send({ cmd: 'validateSession' }, { serviceKey, token })
          .pipe(timeout(this.rpcTimeoutMs)),
      );

      const active =
        response?.data?.active === true || response?.active === true;

      this.sessionCache.set(sid, {
        active,
        expiresAt: Date.now() + this.sessionTtlMs,
      });

      if (!active) {
        throw new UnauthorizedException({
          message: 'Sesión revocada o expirada',
          code: 'SESSION_REVOKED',
        });
      }
    } catch (error: any) {
      if (error instanceof UnauthorizedException) throw error;
      this.logger.warn(
        `No se pudo validar la sesión ${sid} (fail-closed): ${error?.message}`,
      );
      throw new UnauthorizedException({
        message: 'Sesión no válida',
        code: 'SESSION_INVALID',
      });
    }
  }

  private normalizeRoles(roles: JwtPayload['roles']): any[] {
    if (!Array.isArray(roles)) return [];
    return roles.map((role) => {
      if (typeof role === 'string') {
        return { name: role, codeRol: role, permissions: [] };
      }
      return {
        ...role,
        name: role?.name || role?.codeRol || role?.code || '',
        codeRol: role?.codeRol || role?.code || role?.name || '',
        permissions: Array.isArray(role?.permissions) ? role.permissions : [],
      };
    });
  }

  private normalizePermissions(permissions: JwtPayload['permissions']): any[] {
    if (!Array.isArray(permissions)) return [];
    return permissions.map((permission) => {
      if (typeof permission !== 'string') return permission;
      const hasResource = permission.includes(':');
      const [resource, action] = hasResource
        ? permission.split(':', 2)
        : [undefined, permission];
      return {
        name: action,
        resource,
        action,
        isActive: true,
      };
    });
  }
}
