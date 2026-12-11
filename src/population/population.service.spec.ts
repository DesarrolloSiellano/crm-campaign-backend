import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PopulationService } from './population.service';

describe('PopulationService', () => {
  let service: PopulationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PopulationService,
        { provide: getModelToken('Population'), useValue: {} },
      ],
    }).compile();

    service = module.get<PopulationService>(PopulationService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
