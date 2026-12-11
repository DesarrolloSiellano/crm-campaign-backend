import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRE_FEATURE_KEY } from '../decorators/require-feature.decorator';
import { TenantConfigService } from '../tenant-config/tenant-config.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantConfigService: TenantConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const features = this.reflector.getAllAndOverride<string[]>(
      REQUIRE_FEATURE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!features || features.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const user: JwtPayload = request?.user;
    if (!user) {
      throw new ForbiddenException('Usuario no autenticado');
    }

    for (const feature of features) {
      const enabled = await this.tenantConfigService.can(
        user.tenantId,
        user.company,
        feature,
        true,
      );
      if (!enabled) {
        throw new ForbiddenException({
          message: `La función "${feature}" no está habilitada para la empresa.`,
          code: 'FEATURE_DISABLED',
          feature,
        });
      }
    }

    return true;
  }
}
