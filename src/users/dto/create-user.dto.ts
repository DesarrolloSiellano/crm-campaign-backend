import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsOptional()
  @IsString()
  @MinLength(6)
  password?: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  lastName: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  roles?: any;

  @IsOptional()
  @IsArray()
  permissions?: any[];

  @IsOptional()
  @IsArray()
  modules?: any[];

  @IsOptional()
  @IsBoolean()
  isActived?: boolean;

  @IsOptional()
  @IsBoolean()
  isAdmin?: boolean;

  @IsOptional()
  @IsBoolean()
  isNewUser?: boolean;

  @IsOptional()
  @IsBoolean()
  isTrial?: boolean;

  @IsOptional()
  trialEndsAt?: string | Date | null;

  /** Identidad de la empresa/tenant (solo la usa un superadmin). */
  @IsOptional()
  @IsString()
  company?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  // Datos opcionales del líder cuando el usuario se crea con rol LDE.
  @IsOptional()
  @IsString()
  tipoDocumento?: string;

  @IsOptional()
  @IsString()
  numeroDocumento?: string;

  @IsOptional()
  @IsString()
  celular?: string;

  @IsOptional()
  @IsString()
  tipoLider?: string;

  @IsOptional()
  campaign?: any;
}
