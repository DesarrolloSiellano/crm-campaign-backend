export interface JwtRole {
  name?: string;
  codeRol?: string;
  code?: string;
  permissions?: any[];
  [key: string]: any;
}

export type JwtRoleInput = string | JwtRole;
export type JwtPermissionInput = string | Record<string, any>;

export interface JwtPayload {
  _id: any;
  name?: string;
  lastName?: string;
  email?: string;
  username?: string;
  isActived?: boolean;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  company?: string;
  tenantId?: string;
  authSource?: 'microservice' | 'local';
  /** Identificador de sesión emitido por auth-ms. */
  sid?: string;
  /** Identificador de sesión local (refresh token) emitido por el CRM. */
  jti?: string;
  /** Códigos de rol del JWT ligero de auth-ms o roles locales. */
  roles?: JwtRoleInput[];
  /** Permisos `resource:action` del JWT ligero de auth-ms. */
  permissions?: JwtPermissionInput[];
  isTrial?: boolean;
  trialStartedAt?: string | Date | null;
  trialEndsAt?: string | Date | null;
  emailVerified?: boolean;
  mustChangePassword?: boolean;
  isNewUser?: boolean;
  modules?: any[];
  [key: string]: any;
}
