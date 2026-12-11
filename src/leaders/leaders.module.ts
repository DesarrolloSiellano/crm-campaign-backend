import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { LeadersService } from './leaders.service';
import { LeadersController } from './leaders.controller';

@Module({
  imports: [UsersModule],
  controllers: [LeadersController],
  providers: [LeadersService],
})
export class LeadersModule {}
