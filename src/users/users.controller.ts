import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../core/guards/jwt-auth.guard';
import { RolesGuard } from '../core/guards/roles.guard';
import { AdminGuard } from '../core/guards/admin.guard';
import { AdminOnly } from '../core/decorators/admin-only.decorator';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

@Controller('user-management')
@UseGuards(JwtAuthGuard, RolesGuard, AdminGuard)
@AdminOnly()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  async create(@Body() dto: CreateUserDto, @Req() req: any) {
    const user = await this.usersService.create(dto, req.user);
    const { tempPassword, ...safeUser } = user;
    return {
      message: 'Usuario creado exitosamente',
      statusCode: 201,
      status: 'Success',
      data: {
        user: safeUser,
        tempPassword,
      },
      meta: { totalData: 1 },
    };
  }

  @Get()
  findAll(@Req() req: any, @Query('company') company?: string) {
    return this.usersService.findAll(req.user, company);
  }

  @Get('findByPage')
  findByPage(
    @Req() req: any,
    @Query('from') from?: string,
    @Query('limit') limit?: string,
    @Query('global') global?: string,
    @Query('company') company?: string,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.usersService.findByPage(
      from ? parseInt(from, 10) : 0,
      limit ? parseInt(limit, 10) : 100,
      global,
      req.user,
      company,
      tenantId,
    );
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.usersService.findById(id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto, @Req() req: any) {
    return this.usersService.update(id, dto, req.user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.usersService.remove(id, req.user);
  }

  @Post(':id/reset-password')
  async resetPassword(
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
    @Req() req: any,
  ) {
    const result = await this.usersService.resetPassword(
      id,
      req.user,
      dto?.password,
    );
    return {
      message: result.message,
      statusCode: 200,
      status: 'Success',
      data: result.data,
      meta: {
        totalData: 1,
        tempPassword: result.tempPassword,
      },
    };
  }
}
