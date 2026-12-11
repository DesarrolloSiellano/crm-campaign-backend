import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { TenantConfigService } from '../core/tenant-config/tenant-config.service';
import { UserLocal } from './entities/user.entity';

export interface LocalUserScope {
  tenantId?: string;
  company?: string;
}

export interface AssertLocalUserLimitInput extends LocalUserScope {
  roles?: any;
  additionalUsers?: number;
}

/**
 * Aplica `limits.maxUsers` y `limits.roles.<CODE>` a los usuarios locales.
 *
 * auth-ms sigue siendo la autoridad para sus usuarios; este servicio cubre los
 * usuarios que viven en la base de datos del CRM (principalmente líderes).
 */
@Injectable()
export class TenantUserLimitsService {
  private readonly logger = new Logger(TenantUserLimitsService.name);

  constructor(
    @InjectModel('UserLocal') private readonly userModel: Model<UserLocal>,
    private readonly tenantConfigService: TenantConfigService,
  ) {}

  private scopeQuery(scope: LocalUserScope): Record<string, any> | null {
    const query: Record<string, any> = { isActived: { $ne: false } };
    const tenantId = String(scope.tenantId ?? '').trim();
    if (tenantId && tenantId !== '0000000') query.tenantId = tenantId;
    if (scope.company) query.company = scope.company;
    return Object.keys(query).length > 1 ? query : null;
  }

  extractRoleCodes(roles: any): string[] {
    const list = Array.isArray(roles) ? roles : roles ? [roles] : [];
    return Array.from(
      new Set(
        list
          .map((role: any) =>
            typeof role === 'string'
              ? role.trim().toUpperCase()
              : String(role?.codeRol ?? role?.code ?? role?.name ?? '')
                  .trim()
                  .toUpperCase(),
          )
          .filter(Boolean),
      ),
    );
  }

  async assertCanCreate(input: AssertLocalUserLimitInput): Promise<void> {
    const scopeQuery = this.scopeQuery(input);
    if (!scopeQuery) {
      this.logger.warn(
        'No se pueden aplicar límites locales: falta tenantId/company.',
      );
      return;
    }

    const additionalUsers = Math.max(0, input.additionalUsers ?? 1);
    const maxUsers = await this.tenantConfigService.getLimit(
      input.tenantId,
      input.company,
      'limits.maxUsers',
      0,
    );

    if (maxUsers > 0) {
      const used = await this.userModel.countDocuments(scopeQuery);
      if (used + additionalUsers > maxUsers) {
        throw new ConflictException({
          message: `Se alcanzó el límite de usuarios de la empresa (${maxUsers}).`,
          code: 'USER_LIMIT_EXCEEDED',
          limit: maxUsers,
          used,
        });
      }
    }

    const roleCodes = this.extractRoleCodes(input.roles);
    for (const code of roleCodes) {
      await this.assertCanAddRole(input, code);
    }
  }

  async assertCanAddRoles(input: LocalUserScope, roles: any): Promise<void> {
    const roleCodes = this.extractRoleCodes(roles);
    for (const code of roleCodes) {
      await this.assertCanAddRole(input, code);
    }
  }

  private async assertCanAddRole(
    input: LocalUserScope,
    code: string,
  ): Promise<void> {
    const scopeQuery = this.scopeQuery(input);
    if (!scopeQuery) return;

    const limit = await this.tenantConfigService.getLimit(
      input.tenantId,
      input.company,
      `limits.roles.${code}`,
      0,
    );
    if (limit <= 0) return;

    const used = await this.userModel.countDocuments({
      ...scopeQuery,
      'roles.codeRol': code,
    });
    if (used + 1 > limit) {
      throw new ConflictException({
        message: `Se alcanzó el límite de usuarios con rol ${code} (${limit}).`,
        code: 'ROLE_LIMIT_EXCEEDED',
        role: code,
        limit,
        used,
      });
    }
  }
}
