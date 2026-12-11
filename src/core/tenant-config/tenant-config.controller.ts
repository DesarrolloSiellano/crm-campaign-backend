import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TenantConfigService } from './tenant-config.service';

@Controller('tenant-config')
@UseGuards(AuthGuard('jwt'))
export class TenantConfigController {
  constructor(private readonly tenantConfigService: TenantConfigService) {}

  @Get()
  async getConfig(
    @Req() req: any,
    @Query('tenantId') tenantId?: string,
    @Query('company') company?: string,
  ) {
    const user = req.user || {};
    const isSuperAdmin = user.isSuperAdmin === true;
    const scope = isSuperAdmin
      ? {
          tenantId: tenantId || user.tenantId,
          company: company || user.company,
        }
      : { tenantId: user.tenantId, company: user.company };

    const config = await this.tenantConfigService.getConfig(
      scope.tenantId,
      scope.company,
    );

    return {
      message: 'Tenant config retrieved successfully',
      statusCode: 200,
      status: 'Success',
      data: config,
    };
  }
}
