import { Test, TestingModule } from '@nestjs/testing';
import { MultilevelController } from './multilevel.controller';
import { MultilevelService } from './multilevel.service';
import { TenantConfigService } from '../core/tenant-config/tenant-config.service';

describe('MultilevelController', () => {
  let controller: MultilevelController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MultilevelController],
      providers: [
        { provide: MultilevelService, useValue: {} },
        { provide: TenantConfigService, useValue: {} },
      ],
    }).compile();

    controller = module.get<MultilevelController>(MultilevelController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
