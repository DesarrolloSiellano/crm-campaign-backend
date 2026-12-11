import { Global, Module } from '@nestjs/common';
import { FeatureGuard } from '../guards/feature.guard';
import { TenantConfigController } from './tenant-config.controller';
import { TenantConfigService } from './tenant-config.service';

@Global()
@Module({
  controllers: [TenantConfigController],
  providers: [TenantConfigService, FeatureGuard],
  exports: [TenantConfigService, FeatureGuard],
})
export class TenantConfigModule {}
