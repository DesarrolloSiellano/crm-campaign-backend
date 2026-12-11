import { IsString, IsOptional, IsHexColor } from 'class-validator';

export class CreateDigitalCardDto {
  @IsString()
  company: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsHexColor()
  headerBackground?: string;

  @IsOptional()
  @IsHexColor()
  headerTextColor?: string;

  @IsOptional()
  @IsHexColor()
  footerBackground?: string;

  @IsOptional()
  @IsHexColor()
  footerTextColor?: string;

  @IsOptional()
  @IsHexColor()
  borderColor?: string;

  @IsOptional()
  @IsString() // Allowing generic string or URL
  logoUrl?: string;

  @IsOptional()
  borderRadius?: number;

  @IsOptional()
  @IsString()
  borderType?: string;

  @IsOptional()
  showHologram?: boolean;
}
