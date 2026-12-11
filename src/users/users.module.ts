import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UserLocalSchema } from './entities/user.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { TenantUserLimitsService } from './tenant-user-limits.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: 'UserLocal', schema: UserLocalSchema }]),
  ],
  controllers: [UsersController],
  providers: [UsersService, TenantUserLimitsService],
  exports: [UsersService, TenantUserLimitsService],
})
export class UsersModule {}
