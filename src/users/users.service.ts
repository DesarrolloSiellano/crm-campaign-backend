import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as generatePassword from 'generate-password';
import { TenantConfigService } from '../core/tenant-config/tenant-config.service';
import {
  ROLE_DEFINITIONS,
  resolveRoleDefinitions,
  RoleCode,
  RoleDefinition,
} from '../core/constants/roles';
import {
  CRM_MODULE_NAME,
  buildCrmModulesForRoles,
} from '../core/constants/crm-modules';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserLocal } from './entities/user.entity';
import { TenantUserLimitsService } from './tenant-user-limits.service';

export interface UserRequester {
  _id?: string;
  company?: string;
  tenantId?: string;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
}

interface CreateUserInternal extends CreateUserDto {
  _id?: any;
  company?: string;
  tenantId?: string;
  authSource?: string;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private readonly SALT_ROUNDS = 10;

  constructor(
    @InjectModel('UserLocal') private readonly userModel: Model<UserLocal>,
    private readonly tenantConfigService: TenantConfigService,
    private readonly userLimitsService: TenantUserLimitsService,
  ) {}

  private normalizeEmail(email?: string): string {
    return String(email ?? '')
      .trim()
      .toLowerCase();
  }

  private generateTempPassword(): string {
    return generatePassword.generate({
      length: 12,
      numbers: true,
      uppercase: true,
      lowercase: true,
      symbols: '!@#$%^&*_+=-',
      exclude: '"\'/`',
      strict: true,
    });
  }

  private roleCodesOf(user: any): string[] {
    return this.userLimitsService.extractRoleCodes(user?.roles);
  }

  private assignModulesByRoles(roles: RoleDefinition[]): any[] {
    return buildCrmModulesForRoles(roles.map((role) => role.codeRol));
  }

  private flattenPermissions(roles: RoleDefinition[]): any[] {
    const unique = new Map<string, any>();
    for (const role of roles) {
      for (const permission of role.permissions || []) {
        unique.set(permission.action, { ...permission });
      }
    }
    return Array.from(unique.values());
  }

  async findByEmail(email: string, withPassword = false) {
    const query = this.userModel.findOne({
      email: this.normalizeEmail(email),
    });
    if (withPassword) query.select('+password');
    return query.exec();
  }

  async findById(id: string) {
    const user = await this.userModel
      .findById(id)
      .select('-password -refreshTokenIds')
      .exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return user;
  }

  /** Usuario para validación de sesión local (incluye `refreshTokenIds`). */
  async findByIdForAuth(id: string) {
    const user = await this.userModel.findById(id).select('-password').exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return user;
  }

  async findByIdWithPassword(id: string) {
    const user = await this.userModel.findById(id).select('+password').exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return user;
  }

  private sanitize(user: any): any {
    if (!user) return user;
    const plain = user.toObject ? user.toObject() : { ...user };
    delete plain.password;
    delete plain.refreshTokenIds;
    return plain;
  }

  private assertTenantAccess(
    requester: UserRequester | undefined,
    target: any,
  ): void {
    if (!requester || requester.isSuperAdmin) return;

    const targetTenant = String(target?.tenantId ?? '').trim();
    const requesterTenant = String(requester?.tenantId ?? '').trim();
    const tenantOk =
      !requesterTenant ||
      !targetTenant ||
      requesterTenant === targetTenant ||
      targetTenant === '0000000' ||
      requesterTenant === '0000000';
    const companyOk =
      !requester?.company ||
      !target?.company ||
      target.company === requester.company;

    if (!tenantOk || !companyOk) {
      throw new ForbiddenException(
        'No tiene acceso a usuarios de otra empresa',
      );
    }
  }

  async assertCanLogin(user: UserLocal): Promise<void> {
    if (!user?.isActived) {
      throw new ForbiddenException({
        message: 'Usuario inactivo, contacte al administrador',
        code: 'USER_INACTIVE',
      });
    }

    if (!user?.isBlocked) return;

    const blockedUntil = user.blockedUntil
      ? new Date(user.blockedUntil).getTime()
      : null;
    if (blockedUntil === null || blockedUntil > Date.now()) {
      throw new ForbiddenException({
        message:
          blockedUntil === null
            ? 'Usuario bloqueado. Contacte al administrador.'
            : 'Usuario bloqueado temporalmente. Intente nuevamente más tarde.',
        code:
          blockedUntil === null
            ? 'USER_BLOCKED_INDEFINITE'
            : 'USER_BLOCKED_TEMPORARY',
        blockedUntil: user.blockedUntil ?? null,
      });
    }

    // El bloqueo temporal ya expiró: se limpia.
    await this.resetFailedAttempts(String(user._id));
  }

  async validatePassword(
    plainPassword: string,
    hashedPassword: string,
  ): Promise<boolean> {
    if (!plainPassword || !hashedPassword) return false;
    return bcrypt.compare(plainPassword, hashedPassword);
  }

  async create(input: CreateUserInternal, requester?: UserRequester) {
    try {
      const email = this.normalizeEmail(input.email);
      if (!email) {
        throw new BadRequestException('El email es obligatorio');
      }

      const existing = await this.findByEmail(email);
      if (existing) {
        throw new ConflictException({
          message: 'El email ya está registrado en usuarios locales',
          code: 'LOCAL_USER_DUPLICATED_EMAIL',
        });
      }

      const roles = resolveRoleDefinitions(
        input.roles ? input.roles : [ROLE_DEFINITIONS.USR],
      );
      if (roles.length === 0) {
        throw new BadRequestException('Debe indicar al menos un rol válido');
      }

      const company = input.company ?? requester?.company;
      const tenantId = input.tenantId ?? requester?.tenantId;

      await this.userLimitsService.assertCanCreate({
        tenantId,
        company,
        roles,
        additionalUsers: 1,
      });

      let plainPassword = input.password;
      if (!plainPassword) {
        plainPassword = this.generateTempPassword();
      }
      const hashedPassword = await bcrypt.hash(plainPassword, this.SALT_ROUNDS);

      const modules =
        input.modules && input.modules.length > 0
          ? input.modules
          : this.assignModulesByRoles(roles);
      const permissions =
        input.permissions && input.permissions.length > 0
          ? input.permissions
          : this.flattenPermissions(roles);

      const isAdmin =
        roles.some((role) => role.codeRol === 'ADM') ||
        (input.isAdmin === true &&
          (requester?.isAdmin === true || requester?.isSuperAdmin === true));

      const trialDays = await this.tenantConfigService.getLimit(
        tenantId,
        company,
        'limits.trialDays',
        0,
      );
      const isTrial = input.isTrial ?? trialDays > 0;
      const trialStartedAt = isTrial ? new Date() : null;
      const trialEndsAt = isTrial
        ? input.trialEndsAt
          ? new Date(input.trialEndsAt)
          : new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
        : null;

      const userData: any = {
        _id: input._id,
        email,
        password: hashedPassword,
        name: String(input.name ?? '').trim(),
        lastName: String(input.lastName ?? '').trim(),
        phone: input.phone,
        roles,
        permissions,
        modules,
        company,
        tenantId,
        authSource: input.authSource ?? 'local',
        isActived: input.isActived !== undefined ? input.isActived : true,
        isAdmin,
        isSuperAdmin: false,
        isNewUser: input.isNewUser !== undefined ? input.isNewUser : true,
        mustChangePassword: true,
        isTrial,
        trialStartedAt,
        trialEndsAt,
        failedLoginAttempts: 0,
        lastFailedLoginAt: null,
        isBlocked: false,
        blockReason: null,
        blockedUntil: null,
      };

      if (!userData._id) delete userData._id;

      const user = new this.userModel(userData);
      await user.save();

      const publicUser = this.sanitize(user);
      return {
        ...publicUser,
        tempPassword: input.password ? undefined : plainPassword,
      };
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error?.code === 11000) {
        throw new ConflictException({
          message: 'El email ya está registrado en usuarios locales',
          code: 'LOCAL_USER_DUPLICATED_EMAIL',
        });
      }
      this.logger.error(
        `Error creando usuario local: ${error?.message}`,
        error?.stack,
      );
      throw new BadRequestException('Error creando usuario: ' + error.message);
    }
  }

  /**
   * Crea el usuario local asociado a un líder con el mismo `_id` del líder.
   * Devuelve la contraseña temporal para que el admin la entregue.
   */
  async createLocalFromLeader(
    leader: {
      _id: any;
      nombres?: string;
      apellidos?: string;
      email?: string;
      celular?: string;
      telefono?: string;
    },
    requester: UserRequester,
  ) {
    if (!leader?.email) {
      throw new BadRequestException(
        'El líder debe tener un email para crear su acceso local',
      );
    }

    const existingById = await this.userModel.findById(leader._id).exec();
    if (existingById) {
      return {
        user: this.sanitize(existingById),
        tempPassword: undefined,
        created: false,
      };
    }

    const user = await this.create(
      {
        _id: leader._id,
        email: leader.email,
        name: leader.nombres ?? 'Líder',
        lastName: leader.apellidos ?? '',
        phone: leader.celular ?? leader.telefono,
        roles: [ROLE_DEFINITIONS.LDE],
        isActived: true,
        isAdmin: false,
        isNewUser: true,
        company: requester.company,
        tenantId: requester.tenantId,
        authSource: 'local',
      },
      requester,
    );

    return {
      user,
      tempPassword: user.tempPassword,
      created: true,
    };
  }

  async createLocalFromLeaderSafe(
    leader: any,
    requester: UserRequester,
  ): Promise<{ user: any; tempPassword?: string; created: boolean }> {
    try {
      return await this.createLocalFromLeader(leader, requester);
    } catch (error: any) {
      this.logger.error(
        `No se pudo crear el usuario local del líder ${leader?._id}: ${error?.message}`,
        error?.stack,
      );
      throw error;
    }
  }

  async findByPage(
    from = 0,
    limit = 100,
    global?: string,
    requester?: UserRequester,
    company?: string,
    tenantId?: string,
  ) {
    const query: any = { isActived: { $ne: false } };

    const scopedCompany = requester?.isSuperAdmin
      ? company
      : requester?.company;
    const scopedTenant = requester?.isSuperAdmin
      ? tenantId
      : requester?.tenantId;
    if (scopedCompany) query.company = scopedCompany;
    if (scopedTenant && scopedTenant !== '0000000') {
      query.tenantId = scopedTenant;
    }

    if (global && typeof global === 'string') {
      const sanitized = global.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: new RegExp(sanitized, 'i') },
        { lastName: new RegExp(sanitized, 'i') },
        { email: new RegExp(sanitized, 'i') },
        { phone: new RegExp(sanitized, 'i') },
      ];
    }

    const skip = from && from >= 0 ? from : 0;
    const take = limit && limit > 0 ? limit : 100;
    const users = await this.userModel
      .find(query)
      .select('-password -refreshTokenIds')
      .skip(skip)
      .limit(take)
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const totalData = await this.userModel.countDocuments(query);

    return {
      message: 'Usuarios encontrados',
      data: users,
      meta: { totalData },
    };
  }

  async findAll(requester?: UserRequester, company?: string) {
    const query: any = { isActived: { $ne: false } };
    const scopedCompany = requester?.isSuperAdmin
      ? company
      : requester?.company;
    if (scopedCompany) query.company = scopedCompany;
    if (requester?.tenantId && requester.tenantId !== '0000000') {
      query.tenantId = requester.tenantId;
    }
    return this.userModel
      .find(query)
      .select('-password -refreshTokenIds')
      .lean()
      .exec();
  }

  async update(id: string, dto: UpdateUserDto, requester?: UserRequester) {
    try {
      const existing = await this.userModel.findById(id).exec();
      if (!existing) {
        throw new NotFoundException('Usuario no encontrado');
      }
      this.assertTenantAccess(requester, existing);

      const update: any = { ...dto };

      // La identidad de empresa no se cambia desde el body.
      delete update.company;
      delete update.tenantId;
      delete update.isSuperAdmin;

      if (update.isAdmin !== undefined) {
        update.isAdmin =
          update.isAdmin === true &&
          (requester?.isAdmin === true || requester?.isSuperAdmin === true);
      }

      if (update.email) {
        update.email = this.normalizeEmail(update.email);
        const duplicated = await this.userModel.findOne({
          email: update.email,
          _id: { $ne: id },
        });
        if (duplicated) {
          throw new ConflictException({
            message: 'El email ya está registrado en usuarios locales',
            code: 'LOCAL_USER_DUPLICATED_EMAIL',
          });
        }
      }

      if (update.roles !== undefined) {
        const roles = resolveRoleDefinitions(update.roles);
        if (roles.length === 0) {
          throw new BadRequestException('Debe indicar al menos un rol válido');
        }
        const previousCodes = new Set(this.roleCodesOf(existing));
        const added = roles
          .map((role) => role.codeRol)
          .filter((code) => !previousCodes.has(code));
        if (added.length > 0) {
          await this.userLimitsService.assertCanAddRoles(
            {
              tenantId: existing.tenantId,
              company: existing.company,
            },
            added.map((code) => ({ codeRol: code })),
          );
        }
        update.roles = roles;
        update.isAdmin = roles.some((role) => role.codeRol === 'ADM');
        if (!update.modules) {
          update.modules = this.assignModulesByRoles(roles);
        }
        if (!update.permissions) {
          update.permissions = this.flattenPermissions(roles);
        }
      }

      if (update.password) {
        update.password = await bcrypt.hash(update.password, this.SALT_ROUNDS);
        update.isNewUser = true;
        update.mustChangePassword = true;
        update.refreshTokenIds = [];
      }

      const result = await this.userModel
        .findByIdAndUpdate(id, update, {
          new: true,
          runValidators: true,
        })
        .select('-password')
        .exec();

      if (!result) {
        throw new NotFoundException('Usuario no encontrado');
      }

      return {
        message: 'Usuario actualizado exitosamente',
        data: result,
      };
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error?.code === 11000) {
        throw new ConflictException({
          message: 'El email ya está registrado en usuarios locales',
          code: 'LOCAL_USER_DUPLICATED_EMAIL',
        });
      }
      throw new BadRequestException(
        'Error actualizando usuario: ' + error.message,
      );
    }
  }

  async remove(id: string, requester?: UserRequester) {
    const user = await this.userModel.findById(id).exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    this.assertTenantAccess(requester, user);

    user.isActived = false;
    await user.save();

    return { message: 'Usuario desactivado exitosamente' };
  }

  async resetPassword(
    id: string,
    requester?: UserRequester,
    newPassword?: string,
  ) {
    const user = await this.userModel.findById(id).select('+password').exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    this.assertTenantAccess(requester, user);

    const plainPassword = newPassword || this.generateTempPassword();
    user.password = await bcrypt.hash(plainPassword, this.SALT_ROUNDS);
    user.isNewUser = true;
    user.mustChangePassword = true;
    user.failedLoginAttempts = 0;
    user.isBlocked = false;
    user.blockedUntil = null;
    user.blockReason = null;
    user.refreshTokenIds = [];
    await user.save();

    return {
      message: 'Contraseña restablecida exitosamente',
      tempPassword: plainPassword,
      data: this.sanitize(user),
    };
  }

  async setPassword(userId: string, newPassword: string) {
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    user.password = await bcrypt.hash(newPassword, this.SALT_ROUNDS);
    user.isNewUser = true;
    user.mustChangePassword = true;
    await user.save();
    return { message: 'Contraseña actualizada exitosamente' };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.userModel
      .findById(userId)
      .select('+password')
      .exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    const isValid = await bcrypt.compare(currentPassword, user.password);
    if (!isValid) {
      throw new BadRequestException('La contraseña actual es incorrecta');
    }

    user.password = await bcrypt.hash(newPassword, this.SALT_ROUNDS);
    user.isNewUser = false;
    user.mustChangePassword = false;
    user.refreshTokenIds = [];
    await user.save();

    return {
      statusCode: 200,
      status: 'Success',
      message: 'Contraseña actualizada exitosamente',
    };
  }

  async addRefreshTokenId(userId: string, jti: string): Promise<void> {
    await this.userModel
      .updateOne({ _id: userId }, { $addToSet: { refreshTokenIds: jti } })
      .exec();
  }

  async rotateRefreshTokenId(
    userId: string,
    oldJti: string,
    newJti: string,
  ): Promise<void> {
    // MongoDB no permite $pull y $addToSet sobre el mismo array en un solo
    // update; se hacen dos operaciones atómicas independientes.
    await this.userModel
      .updateOne({ _id: userId }, { $pull: { refreshTokenIds: oldJti } })
      .exec();
    await this.userModel
      .updateOne({ _id: userId }, { $addToSet: { refreshTokenIds: newJti } })
      .exec();
  }

  async removeRefreshTokenId(userId: string, jti: string): Promise<void> {
    await this.userModel
      .updateOne({ _id: userId }, { $pull: { refreshTokenIds: jti } })
      .exec();
  }

  async clearRefreshTokenIds(userId: string): Promise<void> {
    await this.userModel
      .updateOne({ _id: userId }, { $set: { refreshTokenIds: [] } })
      .exec();
  }

  async registerFailedAttempt(
    user: UserLocal,
    maxAttempts: number,
    lockMinutes: number,
  ): Promise<{
    blocked: boolean;
    indefinite?: boolean;
    minutes?: number;
  }> {
    const attempts = Number(user.failedLoginAttempts ?? 0) + 1;
    const update: Record<string, any> = {
      failedLoginAttempts: attempts,
      lastFailedLoginAt: new Date(),
    };

    if (maxAttempts > 0 && attempts > maxAttempts) {
      const indefinite = lockMinutes <= 0;
      const blockedUntil = indefinite
        ? null
        : new Date(Date.now() + lockMinutes * 60 * 1000);
      update.isBlocked = true;
      update.blockedUntil = blockedUntil;
      update.blockReason = 'auto';
      await this.userModel
        .updateOne({ _id: user._id }, { $set: update })
        .exec();
      return { blocked: true, indefinite, minutes: lockMinutes };
    }

    await this.userModel.updateOne({ _id: user._id }, { $set: update }).exec();
    return { blocked: false };
  }

  async resetFailedAttempts(userId: string): Promise<void> {
    await this.userModel
      .updateOne(
        { _id: userId },
        {
          $set: {
            isBlocked: false,
            blockedUntil: null,
            blockReason: null,
            failedLoginAttempts: 0,
          },
        },
      )
      .exec();
  }

  async getProfile(userId: string) {
    const user = await this.userModel
      .findById(userId)
      .select('-password')
      .exec();
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    const roles = user.roles?.length ? user.roles : [ROLE_DEFINITIONS.USR];
    const permissions = user.permissions?.length
      ? user.permissions
      : this.flattenPermissions(resolveRoleDefinitions(roles));
    const modules = user.modules?.length
      ? user.modules
      : this.assignModulesByRoles(resolveRoleDefinitions(roles));

    return {
      user: {
        _id: user._id,
        name: user.name,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        isAdmin: user.isAdmin || false,
        isSuperAdmin: user.isSuperAdmin || false,
        isNewUser: user.isNewUser || false,
        mustChangePassword: user.mustChangePassword || false,
        isActived: user.isActived,
        isTrial: user.isTrial || false,
        trialEndsAt: user.trialEndsAt ?? null,
        emailVerified: true,
        company: user.company,
        tenantId: user.tenantId,
        authSource: user.authSource || 'local',
      },
      roles,
      permissions,
      modules,
    };
  }

  async syncLeaderEmail(leaderId: string, email?: string): Promise<void> {
    if (!leaderId || !email) return;
    await this.userModel
      .updateOne(
        { _id: leaderId },
        { $set: { email: this.normalizeEmail(email) } },
      )
      .exec()
      .catch((error) => {
        this.logger.warn(
          `No se pudo sincronizar el email del usuario local ${leaderId}: ${error?.message}`,
        );
      });
  }

  async deactivateLeaderUser(leaderId: string): Promise<void> {
    if (!leaderId) return;
    await this.userModel
      .updateOne({ _id: leaderId }, { $set: { isActived: false } })
      .exec()
      .catch((error) => {
        this.logger.warn(
          `No se pudo desactivar el usuario local ${leaderId}: ${error?.message}`,
        );
      });
  }

  async ensureLeaderLocalAccess(leader: any, requester: UserRequester) {
    const existing = await this.userModel.findById(leader._id).exec();
    if (existing) {
      const result = await this.resetPassword(String(leader._id), requester);
      return {
        user: result.data,
        tempPassword: result.tempPassword,
        created: false,
      };
    }

    return this.createLocalFromLeader(leader, requester);
  }

  async findByPageForLeader(leaderId: string) {
    return this.userModel.findById(leaderId).select('-password').lean().exec();
  }

  getModuleName(): string {
    return CRM_MODULE_NAME;
  }

  getRoleDefinition(code: RoleCode): RoleDefinition {
    return ROLE_DEFINITIONS[code];
  }
}
