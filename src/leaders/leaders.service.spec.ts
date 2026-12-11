import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { LeadersService } from './leaders.service';
import { UsersService } from '../users/users.service';

describe('LeadersService', () => {
  let service: LeadersService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadersService,
        { provide: getModelToken('Leader'), useValue: {} },
        { provide: getModelToken('Campaign'), useValue: {} },
        { provide: getModelToken('Multilevel'), useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();

    service = module.get<LeadersService>(LeadersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
