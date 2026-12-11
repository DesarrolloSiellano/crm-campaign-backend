import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { MultilevelService } from './multilevel.service';

describe('MultilevelService', () => {
  let service: MultilevelService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MultilevelService,
        { provide: getModelToken('Multilevel'), useValue: {} },
        { provide: getModelToken('Leader'), useValue: {} },
      ],
    }).compile();

    service = module.get<MultilevelService>(MultilevelService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
