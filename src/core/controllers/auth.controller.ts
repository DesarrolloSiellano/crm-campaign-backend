import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from '../services/auth.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RefreshToken } from './auth.dto';
import { LoginDto } from '../../users/dto/login.dto';
import { ChangePasswordDto } from '../../users/dto/change-password.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login-local')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  loginLocal(@Body() dto: LoginDto) {
    return this.authService.loginLocal(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  getProfile(@Req() req: any) {
    const user = req.user || {};
    return this.authService.getProfile(user._id, user.authSource);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(@Body() dto: ChangePasswordDto, @Req() req: any) {
    const user = req.user || {};
    return this.authService.changePassword(dto, user.authSource, user._id);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  refresh(@Body() dto: RefreshToken) {
    return this.authService.refreshAccessToken(
      dto?.refreshToken || dto?.refresh_token || '',
    );
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@Body() dto: RefreshToken) {
    return this.authService.logout(
      dto?.refreshToken || dto?.refresh_token || undefined,
    );
  }
}
