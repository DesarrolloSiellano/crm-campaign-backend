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
import { tenantLocalStorage } from '../core/database/tenant.context';
import { TenantConfigService } from '../core/tenant-config/tenant-config.service';
import { Campaign } from '../campaigns/entities/campaign.entity';
import { Leader } from '../leaders/entities/leader.entity';
import { Multilevel } from '../multilevel/entities/multilevel.entity';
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
    @InjectModel('Leader') private readonly leaderModel: Model<Leader>,
    @InjectModel('Multilevel')
    private readonly multilevelModel: Model<Multilevel>,
    @InjectModel('Campaign')
    private readonly campaignModel: Model<Campaign>,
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

  /**
   * Resuelve la identidad de empresa/tenant. El body nunca es autoridad para
   * un usuario normal; solo un superadmin puede indicar otra empresa.
   */
  private resolveScope(input?: CreateUserInternal, requester?: UserRequester) {
    const store = tenantLocalStorage.getStore();
    const storeCompany = requester?.company ?? store?.companyId;
    const storeTenant = requester?.tenantId ?? store?.tenantId;

    if (requester?.isSuperAdmin !== true) {
      return { company: storeCompany, tenantId: storeTenant };
    }

    const company = input?.company ?? storeCompany;
    let tenantId = input?.tenantId;
    // Misma empresa: se puede heredar el tenant del superadmin. Otra empresa
    // exige `tenantId` explícito para no guardar datos en el tenant equivocado.
    if (!tenantId && company === storeCompany) {
      tenantId = storeTenant;
    }
    return { company, tenantId };
  }

  private hasLeaderRole(roles: RoleDefinition[]): boolean {
    return roles.some((role) => role.codeRol === 'LDE');
  }

  private normalizeTenantId(tenantId?: string): string {
    return String(tenantId ?? '').trim();
  }

  /** Genera un valor único y visible para datos obligatorios pendientes. */
  private pendingValue(id: any): string {
    return `PEND-${String(id)}`;
  }

  private async findLeaderById(id: any) {
    return this.leaderModel.findById(id).lean().exec();
  }

  /**
   * Garantiza que un usuario con rol LDE tenga su líder local y su nodo
   * multinivel de nivel 1. Es la regla inversa: usuario -> líder.
   */
  private async ensureLeaderForUser(
    user: any,
    input?: CreateUserInternal,
  ): Promise<{ created: boolean; leader: any }> {
    const leaderId = user._id;
    let leader: any = await this.findLeaderById(leaderId);
    let created = false;

    if (!leader) {
      const tipoDocumento =
        input?.tipoDocumento?.trim() || 'Pendiente de completar';
      const numeroDocumento =
        input?.numeroDocumento?.trim() || this.pendingValue(leaderId);
      const celular =
        input?.celular?.trim() ||
        user.phone?.trim() ||
        this.pendingValue(leaderId);

      let campaign: any = input?.campaign;
      if (campaign?._id) {
        const campaignFound = await this.campaignModel
          .findOne({
            _id: campaign._id,
            company: user.company,
            tenantId: user.tenantId,
          })
          .lean()
          .exec();
        if (!campaignFound) {
          throw new BadRequestException(
            'La campaña del líder no pertenece a la empresa/tenant',
          );
        }
        campaign = campaignFound;
      }

      const leaderWithEmail = await this.leaderModel
        .findOne({ email: this.normalizeEmail(user.email) })
        .lean()
        .exec();
      if (leaderWithEmail) {
        throw new ConflictException({
          message:
            'El email ya pertenece a otro líder. Edita ese líder o usa un email diferente.',
          code: 'LEADER_DUPLICATED_EMAIL',
        });
      }

      const leaderData: any = {
        _id: leaderId,
        nombres: user.name,
        apellidos: user.lastName,
        tipoDocumento,
        numeroDocumento,
        celular,
        telefono: user.phone,
        email: this.normalizeEmail(user.email),
        fechaNacimiento: '',
        sexo: '',
        direccion: '',
        comuna: '',
        barrio: '',
        vereda: '',
        corregimiento: '',
        departamento: '',
        ciudad: '',
        tipoLider: input?.tipoLider?.trim() || 'Líder',
        urlFoto: '',
        zonaInfluencia: '',
        numeroVotantes: '0',
        campaign,
        isUserModule: true,
        idUser: leaderId,
        company: user.company,
        tenantId: user.tenantId,
      };

      leader = await new this.leaderModel(leaderData).save();
      created = true;
    }

    // Nodo raíz del multinivel: sin él, el líder no puede generar su red ni
    // aparecer en la georreferencia.
    const rootNode = await this.multilevelModel
      .findOne({ idInvited: leaderId, idParentLevel: leaderId })
      .lean()
      .exec();

    if (!rootNode) {
      try {
        await new this.multilevelModel({
          idInvited: leaderId,
          idParentLevel: leaderId,
          levelShow: '1',
          level: 1,
          profile: `Líder ${leader.tipoLider || ''}`.trim() || 'Líder',
          actived: true,
          firstName: leader.nombres,
          lastName: leader.apellidos,
          whatsapp: leader.celular,
          email: leader.email,
          policy: true,
          conditions: true,
          company: leader.company,
          tenantId: leader.tenantId,
          campaign: leader.campaign,
        }).save();
      } catch (error: any) {
        // Si el líder se acaba de crear junto con su usuario, se revierte para
        // no dejar un usuario LDE sin nodo multinivel.
        if (created) {
          await this.leaderModel
            .deleteOne({ _id: leaderId })
            .exec()
            .catch(() => undefined);
        }
        throw error;
      }
    }

    return { created, leader };
  }

  private async syncLeaderProfile(
    leaderId: any,
    data: {
      name?: string;
      lastName?: string;
      email?: string;
      phone?: string;
    },
  ): Promise<void> {
    const set: Record<string, any> = {};
    if (data.name !== undefined) set.nombres = data.name;
    if (data.lastName !== undefined) set.apellidos = data.lastName;
    if (data.email !== undefined) set.email = this.normalizeEmail(data.email);
    if (data.phone !== undefined && String(data.phone).trim() !== '') {
      set.celular = data.phone;
    }

    if (Object.keys(set).length === 0) return;

    await this.leaderModel
      .updateOne({ _id: leaderId }, { $set: set }, { runValidators: true })
      .exec();

    const multilevelSet: Record<string, any> = {};
    if (set.nombres !== undefined) multilevelSet.firstName = set.nombres;
    if (set.apellidos !== undefined) multilevelSet.lastName = set.apellidos;
    if (set.email !== undefined) multilevelSet.email = set.email;
    if (set.celular !== undefined) multilevelSet.whatsapp = set.celular;

    if (Object.keys(multilevelSet).length > 0) {
      await this.multilevelModel
        .updateMany(
          { idInvited: leaderId, idParentLevel: leaderId },
          { $set: multilevelSet },
          { runValidators: true },
        )
        .exec();
    }
  }

  /** Mantiene sincronizado el usuario local cuando cambia el líder. */
  async syncLeaderToUser(
    leader: any,
    requester?: UserRequester,
  ): Promise<{ created: boolean; tempPassword?: string }> {
    if (!leader?._id || !leader?.email) return { created: false };

    const existing = await this.userModel.findById(leader._id).exec();
    if (!existing) {
      const access = await this.createLocalFromLeader(leader, {
        _id: requester?._id,
        company: leader.company,
        tenantId: leader.tenantId,
        isAdmin: requester?.isAdmin,
        isSuperAdmin: requester?.isSuperAdmin,
      });
      return { created: access.created, tempPassword: access.tempPassword };
    }

    const update: Record<string, any> = {};
    if (leader.nombres !== undefined) update.name = leader.nombres;
    if (leader.apellidos !== undefined) update.lastName = leader.apellidos;
    if (leader.celular !== undefined) update.phone = leader.celular;
    if (leader.email !== undefined) {
      const email = this.normalizeEmail(leader.email);
      if (email !== existing.email) {
        const duplicated = await this.userModel
          .findOne({ email, _id: { $ne: leader._id } })
          .setOptions({ bypassTenant: true })
          .lean()
          .exec();
        if (duplicated) {
          throw new ConflictException({
            message: 'El email ya está registrado en usuarios locales',
            code: 'LOCAL_USER_DUPLICATED_EMAIL',
          });
        }
        update.email = email;
      }
    }

    if (Object.keys(update).length > 0) {
      await this.userModel
        .updateOne({ _id: leader._id }, { $set: update })
        .exec();
    }

    return { created: false };
  }

  /**
   * Valida antes de escribir en `leaders` que el email no choque con otro
   * usuario local. Evita actualizar el líder y fallar después.
   */
  async assertLeaderUserEmailAvailable(
    leaderId: any,
    email?: string,
  ): Promise<void> {
    if (!email) return;
    const normalized = this.normalizeEmail(email);
    const duplicated = await this.userModel
      .findOne({ email: normalized, _id: { $ne: leaderId } })
      .setOptions({ bypassTenant: true })
      .lean()
      .exec();
    if (duplicated) {
      throw new ConflictException({
        message: 'El email ya está registrado en usuarios locales',
        code: 'LOCAL_USER_DUPLICATED_EMAIL',
      });
    }
  }

  /** Evita que el usuario deje al líder con datos únicos duplicados. */
  private async assertLeaderProfileAvailable(
    leaderId: any,
    data: { email?: string; celular?: string; numeroDocumento?: string },
  ): Promise<void> {
    const or: any[] = [];
    if (data.email) {
      or.push({ email: this.normalizeEmail(data.email) });
    }
    if (data.celular) or.push({ celular: data.celular });
    if (data.numeroDocumento) {
      or.push({ numeroDocumento: data.numeroDocumento });
    }
    if (or.length === 0) return;

    const duplicated = await this.leaderModel
      .findOne({ _id: { $ne: leaderId }, $or: or })
      .lean()
      .exec();
    if (duplicated) {
      throw new ConflictException({
        message:
          'Los datos del usuario ya están asociados a otro líder de la empresa',
        code: 'LEADER_DATA_DUPLICATED',
      });
    }
  }

  async findByEmail(email: string, withPassword = false) {
    // El email identifica globalmente al usuario (también en el login, donde
    // todavía no hay contexto de tenant). Las búsquedas por email no se
    // limitan al tenant del token.
    const query = this.userModel
      .findOne({
        email: this.normalizeEmail(email),
      })
      .setOptions({ bypassTenant: true });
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

    const targetTenant = this.normalizeTenantId(target?.tenantId);
    const requesterTenant = this.normalizeTenantId(requester?.tenantId);

    // Sin identidad completa no se puede garantizar el aislamiento.
    if (!targetTenant || !requesterTenant) {
      throw new ForbiddenException(
        'No se pudo resolver la empresa/tenant del usuario',
      );
    }

    const tenantOk = requesterTenant === targetTenant;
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

      const { company, tenantId } = this.resolveScope(input, requester);
      if (!company || !tenantId) {
        throw new BadRequestException(
          'No se pudo resolver la empresa/tenant del usuario',
        );
      }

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

      // Regla de negocio: todo usuario con rol LDE tiene un líder local con
      // el mismo `_id`. Si el líder no se puede crear, se revierte el usuario.
      if (this.hasLeaderRole(roles)) {
        try {
          await this.ensureLeaderForUser(user, input);
        } catch (error: any) {
          await this.userModel
            .deleteOne({ _id: user._id })
            .exec()
            .catch(() => undefined);
          throw error;
        }
      }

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
      tipoDocumento?: string;
      numeroDocumento?: string;
      tipoLider?: string;
      campaign?: any;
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
        tipoDocumento: leader.tipoDocumento,
        numeroDocumento: leader.numeroDocumento,
        celular: leader.celular,
        tipoLider: leader.tipoLider,
        campaign: leader.campaign,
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
    if (scopedTenant) {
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
    if (!requester?.isSuperAdmin && requester?.tenantId) {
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
        const duplicated = await this.userModel
          .findOne({
            email: update.email,
            _id: { $ne: id },
          })
          .setOptions({ bypassTenant: true });
        if (duplicated) {
          throw new ConflictException({
            message: 'El email ya está registrado en usuarios locales',
            code: 'LOCAL_USER_DUPLICATED_EMAIL',
          });
        }
      }

      // Si el usuario representa un líder, valida primero los datos únicos del
      // líder para no dejar las dos colecciones en estados distintos.
      const existingLeader = await this.findLeaderById(id);
      const willBeLeader =
        this.hasLeaderRole(resolveRoleDefinitions(existing.roles)) ||
        (update.roles !== undefined &&
          this.hasLeaderRole(resolveRoleDefinitions(update.roles)));

      if (willBeLeader || existingLeader) {
        await this.assertLeaderProfileAvailable(id, {
          email: update.email,
          celular: update.phone,
          numeroDocumento: update.numeroDocumento,
        });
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

      // Regla inversa: si el usuario es o será líder, el líder local existe y
      // queda sincronizado con nombres, email y celular.
      const resultRoles = resolveRoleDefinitions(result.roles);
      const isLeaderUser = this.hasLeaderRole(resultRoles);
      if (isLeaderUser || existingLeader) {
        if (isLeaderUser && !existingLeader) {
          await this.ensureLeaderForUser(result, update);
        }
        await this.syncLeaderProfile(id, {
          name: result.name,
          lastName: result.lastName,
          email: result.email,
          phone: result.phone,
        });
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

    // Un usuario líder se elimina desde Líderes para que también se limpien su
    // multinivel y sus referencias. Aquí solo se permiten usuarios staff.
    const leader = await this.findLeaderById(id);
    if (leader) {
      throw new ConflictException({
        message:
          'Este usuario tiene un líder asociado. Elimínalo desde la página Líderes para mantener la consistencia.',
        code: 'LEADER_USER_REQUIRES_LEADER_DELETE',
      });
    }

    user.isActived = false;
    user.refreshTokenIds = [];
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
      .updateOne(
        { _id: leaderId },
        { $set: { isActived: false, refreshTokenIds: [] } },
      )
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
