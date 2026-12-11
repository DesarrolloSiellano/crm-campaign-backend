import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { firstValueFrom, timeout } from 'rxjs';
import axios from 'axios';
import * as crypto from 'crypto';
import { UsersService } from '../../users/users.service';
import { TenantConfigService } from '../tenant-config/tenant-config.service';
import { LoginDto } from '../../users/dto/login.dto';
import { ChangePasswordDto } from '../../users/dto/change-password.dto';
import { ChangePassword } from '../interfaces/interfaces';
import { CRM_MODULE_NAME, buildCrmModule } from '../constants/crm-modules';

const RPC_TIMEOUT_MS = 5_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');

  constructor(
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly tenantConfigService: TenantConfigService,
  ) {}

  private get serviceKey(): string {
    const serviceKey = this.configService.get<string>('SERVICE_API_KEY');
    if (!serviceKey) {
      throw new UnauthorizedException({
        message: 'SERVICE_API_KEY no configurada',
        code: 'AUTH_VALIDATION_UNAVAILABLE',
      });
    }
    return serviceKey;
  }

  private get accessExpiration(): string {
    return (
      this.configService.get<string>('LOCAL_JWT_ACCESS_EXPIRATION') || '1h'
    );
  }

  private get refreshExpiration(): string {
    return (
      this.configService.get<string>('LOCAL_JWT_REFRESH_EXPIRATION') || '7d'
    );
  }

  private buildLocalPayload(user: any, jti: string) {
    return {
      _id: user._id,
      name: user.name,
      lastName: user.lastName,
      email: user.email,
      username: user.email,
      isActived: user.isActived !== false,
      isAdmin: user.isAdmin === true,
      isSuperAdmin: user.isSuperAdmin === true,
      company: user.company,
      tenantId: user.tenantId,
      roles: (user.roles || []).map((role: any) => role.codeRol || role.name),
      permissions: (user.permissions || [])
        .map((permission: any) => permission.action || permission)
        .filter(Boolean),
      isTrial: user.isTrial === true,
      trialStartedAt: user.trialStartedAt ?? null,
      trialEndsAt: user.trialEndsAt ?? null,
      mustChangePassword: user.mustChangePassword === true,
      isNewUser: user.isNewUser === true,
      authSource: 'local',
      jti,
    };
  }

  private signLocalTokens(user: any, jti: string) {
    const payload = this.buildLocalPayload(user, jti);
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: this.accessExpiration as any,
    });
    const refreshToken = this.jwtService.sign(
      { _id: user._id, authSource: 'local', jti },
      { expiresIn: this.refreshExpiration as any },
    );

    return {
      payload,
      accessToken,
      refreshToken,
      access_token: accessToken,
      refresh_token: refreshToken,
    };
  }

  private assertTrialValid(user: any): void {
    if (!user?.isTrial || !user?.trialEndsAt || user?.isSuperAdmin) return;
    if (new Date(user.trialEndsAt).getTime() <= Date.now()) {
      throw new ForbiddenException({
        message: 'Tu período de prueba ha expirado. Contacta al administrador.',
        code: 'TRIAL_EXPIRED',
      });
    }
  }

  private publicLocalUser(user: any) {
    return {
      _id: user._id,
      name: user.name,
      lastName: user.lastName,
      email: user.email,
      phone: user.phone,
      isAdmin: user.isAdmin === true,
      isSuperAdmin: user.isSuperAdmin === true,
      isNewUser: user.isNewUser === true,
      mustChangePassword: user.mustChangePassword === true,
      isTrial: user.isTrial === true,
      trialEndsAt: user.trialEndsAt ?? null,
      isActived: user.isActived !== false,
      company: user.company,
      tenantId: user.tenantId,
      roles: user.roles || [],
      permissions: user.permissions || [],
      authSource: 'local',
    };
  }

  async loginLocal(login: LoginDto) {
    const email = String(login?.email ?? '')
      .trim()
      .toLowerCase();
    const user = await this.usersService.findByEmail(email, true);

    if (!user || !user.isActived) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    await this.usersService.assertCanLogin(user);
    this.assertTrialValid(user);

    const isValid = await this.usersService.validatePassword(
      login.password,
      user.password,
    );

    if (!isValid) {
      const maxAttempts = await this.tenantConfigService.getLimit(
        user.tenantId,
        user.company,
        'security.maxFailedAttempts',
        3,
      );
      const lockMinutes = await this.tenantConfigService.getLimit(
        user.tenantId,
        user.company,
        'security.lockMinutes',
        15,
      );
      const lock = await this.usersService.registerFailedAttempt(
        user,
        maxAttempts,
        lockMinutes,
      );

      if (lock.blocked) {
        const message = lock.indefinite
          ? 'Usuario bloqueado. Contacte al administrador.'
          : `Usuario bloqueado temporalmente. Intente nuevamente en ${lock.minutes} minuto(s).`;
        const code = lock.indefinite
          ? 'USER_BLOCKED_INDEFINITE'
          : 'USER_BLOCKED_TEMPORARY';
        throw new ForbiddenException({
          message,
          code,
          errors: [{ code, message }],
        });
      }

      throw new UnauthorizedException('Credenciales inválidas');
    }

    await this.usersService.resetFailedAttempts(String(user._id));

    const jti = crypto.randomUUID();
    await this.usersService.addRefreshTokenId(String(user._id), jti);
    const tokens = this.signLocalTokens(user, jti);
    return {
      message: 'Login successful',
      statusCode: 200,
      status: 'Success',
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.publicLocalUser(user),
      meta: {
        payload: tokens.payload,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        totalData: 1,
      },
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<any> {
    if (!refreshToken) {
      throw new UnauthorizedException('Token no válido');
    }

    const decoded: any = this.jwtService.decode(refreshToken);
    if (!decoded) {
      throw new UnauthorizedException('Token no válido');
    }

    if (decoded.authSource === 'local') {
      return this.refreshLocal(refreshToken);
    }

    if (decoded.sid) {
      return this.refreshAuthMs(refreshToken);
    }

    // Compatibilidad con refresh locales antiguos sin authSource.
    return this.refreshLocal(refreshToken);
  }

  private async refreshLocal(refreshToken: string) {
    try {
      const payload: any = this.jwtService.verify(refreshToken);
      const userId = payload._id;

      const user = await this.usersService.findByIdWithPassword(userId);
      await this.usersService.assertCanLogin(user);
      this.assertTrialValid(user);

      if (
        !payload.jti ||
        !Array.isArray(user.refreshTokenIds) ||
        !user.refreshTokenIds.includes(payload.jti)
      ) {
        throw new UnauthorizedException({
          message: 'Sesión revocada o expirada',
          code: 'SESSION_REVOKED',
        });
      }

      const jti = crypto.randomUUID();
      await this.usersService.rotateRefreshTokenId(
        String(user._id),
        payload.jti,
        jti,
      );
      const tokens = this.signLocalTokens(user, jti);
      return {
        statusCode: 200,
        status: 'Success',
        message: 'Token refreshed successfully',
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        payload: tokens.payload,
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }
      this.logger.warn(
        `Refresh local inválido: ${error?.message}`,
        error?.stack,
      );
      throw new UnauthorizedException('Token no válido');
    }
  }

  private async refreshAuthMs(refreshToken: string) {
    try {
      const response: any = await firstValueFrom(
        this.userClient
          .send(
            { cmd: 'refresh' },
            { serviceKey: this.serviceKey, refreshToken },
          )
          .pipe(timeout(RPC_TIMEOUT_MS)),
      );

      if (response?.status === 'Error') {
        throw new UnauthorizedException(response?.message || 'Token no válido');
      }

      const accessToken =
        response?.accessToken ??
        response?.data?.accessToken ??
        response?.meta?.accessToken;
      const newRefreshToken =
        response?.refreshToken ??
        response?.data?.refreshToken ??
        response?.meta?.refreshToken;

      if (!accessToken || !newRefreshToken) {
        throw new UnauthorizedException('Token no válido');
      }

      return {
        statusCode: 200,
        status: 'Success',
        message: 'Token refreshed successfully',
        accessToken,
        refreshToken: newRefreshToken,
        access_token: accessToken,
        refresh_token: newRefreshToken,
      };
    } catch (error: any) {
      if (error instanceof UnauthorizedException) throw error;
      this.logger.warn(
        `Refresh auth-ms inválido o expirado: ${error?.message}`,
      );
      throw new UnauthorizedException('Token no válido');
    }
  }

  async getProfile(userId: string, authSource?: string): Promise<any> {
    if (authSource === 'local') {
      const profile = await this.usersService.getProfile(userId);
      const tenantConfig = await this.tenantConfigService.getConfig(
        profile.user.tenantId,
        profile.user.company,
      );

      return {
        message: 'Profile retrieved successfully',
        statusCode: 200,
        status: 'Success',
        data: {
          ...profile,
          tenantConfig,
        },
        meta: { totalData: 1, id: userId },
      };
    }

    const response: any = await firstValueFrom(
      this.userClient
        .send(
          { cmd: 'getUserProfile' },
          { serviceKey: this.serviceKey, _id: userId },
        )
        .pipe(timeout(RPC_TIMEOUT_MS)),
    );

    if (response?.status === 'Error') {
      throw new UnauthorizedException(
        response?.message || 'No se pudo obtener el perfil',
      );
    }

    const data = response?.data ?? response;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new UnauthorizedException('auth-ms devolvió un perfil inválido');
    }

    const user = data.user || {};
    const tenantConfig =
      data.tenantConfig ??
      (await this.tenantConfigService.getConfig(user.tenantId, user.company));

    const modules = Array.isArray(data.modules) ? [...data.modules] : [];

    // Salvaguarda para superadmin: auth-ms puede no tener asignado el módulo
    // crmCampaign, pero el superadmin debe poder administrar la plataforma.
    // Se agrega el catálogo local de rutas del CRM sin duplicar si ya existe.
    if (
      user.isSuperAdmin &&
      !modules.some((mod: any) => mod?.name === CRM_MODULE_NAME)
    ) {
      modules.push(buildCrmModule(['ADM']));
    }

    return {
      message: 'Profile retrieved successfully',
      statusCode: 200,
      status: 'Success',
      data: {
        user,
        roles: data.roles || [],
        permissions: data.permissions || [],
        modules,
        tenantConfig,
      },
      meta: { totalData: 1, id: userId },
    };
  }

  async changePassword(
    changePassword: ChangePasswordDto | ChangePassword,
    authSource?: string,
    userId?: string,
  ) {
    if (authSource === 'local') {
      if (!userId) {
        throw new UnauthorizedException('Token no válido');
      }
      return this.usersService.changePassword(
        userId,
        changePassword.currentPassword,
        changePassword.newPassword,
      );
    }

    try {
      const response: any = await firstValueFrom(
        this.userClient
          .send(
            { cmd: 'changePassword' },
            {
              serviceKey: this.serviceKey,
              id: userId,
              currentPassword: changePassword.currentPassword,
              newPassword: changePassword.newPassword,
            },
          )
          .pipe(timeout(RPC_TIMEOUT_MS)),
      );

      if (response?.status === 'Error') {
        throw new BadRequestException(
          response?.message || 'No se pudo cambiar la contraseña',
        );
      }

      return {
        statusCode: 200,
        status: 'Success',
        message: response?.message ?? 'Contraseña actualizada exitosamente',
        data: response?.data ?? response ?? null,
      };
    } catch (error: any) {
      if (error instanceof BadRequestException) throw error;
      this.logger.error(
        `Error en microservicio de usuarios (changePassword): ${error?.message}`,
        error?.stack,
      );
      throw new BadRequestException(
        error?.message || 'No se pudo cambiar la contraseña',
      );
    }
  }

  async logout(refreshToken?: string) {
    if (refreshToken) {
      const decoded: any = this.jwtService.decode(refreshToken);
      if (decoded?.authSource === 'local') {
        try {
          const verified: any = this.jwtService.verify(refreshToken);
          if (verified?._id && verified?.jti) {
            await this.usersService.removeRefreshTokenId(
              String(verified._id),
              String(verified.jti),
            );
          }
        } catch {
          // token local inválido/expirado: no hay nada que revocar
        }
      } else {
        const authApiUrl = this.configService.get<string>('AUTH_API_URL');
        if (authApiUrl) {
          try {
            await axios.post(
              `${authApiUrl.replace(/\/+$/, '')}/auth/logout`,
              { refreshToken },
              { timeout: 3_000 },
            );
          } catch (error: any) {
            this.logger.warn(
              `No se pudo revocar la sesión en auth-ms: ${error?.message}`,
            );
          }
        }
      }
    }

    return {
      message: 'Session closed',
      statusCode: 200,
      status: 'Success',
    };
  }
}
