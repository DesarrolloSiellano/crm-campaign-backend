import { IsOptional, IsString } from 'class-validator';

export class RefreshToken {
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @IsOptional()
  @IsString()
  refresh_token?: string;
}
