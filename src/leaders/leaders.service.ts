import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import moment from 'moment';
import { CreateLeaderDto } from './dto/create-leader.dto';
import { UpdateLeaderDto } from './dto/update-leader.dto';
import { InjectModel } from '@nestjs/mongoose';
import mongoose, { Model } from 'mongoose';
import { Leader } from './entities/leader.entity';
import { Multilevel } from 'src/multilevel/entities/multilevel.entity';
import { UpdateCampaignDto } from 'src/campaigns/dto/update-campaign.dto';
import { Campaign } from '../campaigns/entities/campaign.entity';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { UsersService, UserRequester } from '../users/users.service';

@Injectable()
export class LeadersService {
  private readonly logger = new Logger(LeadersService.name);
  private http = new HttpService();
  private readonly STORAGE_API_URL: string;
  constructor(
    @InjectModel('Leader') private readonly leaderModel: Model<Leader>,
    @InjectModel('Campaign') private readonly campaignModel: Model<Campaign>,
    @InjectModel('Multilevel')
    private readonly multilevelModel: Model<Multilevel>,
    private readonly usersService: UsersService,
    private configService: ConfigService,
  ) {
    this.STORAGE_API_URL = this.configService.get('DOCUMENT_STORAGE_API')!;
  }

  private async checkAndCloseCampaign(campaign: any): Promise<void> {
    if (!campaign) return;

    if (campaign.status === 'CERRADA') {
      return;
    }

    const now = moment().startOf('day');
    const end = campaign.endDate
      ? moment(campaign.endDate, 'YYYY-MM-DD').endOf('day')
      : null;

    if (end && now.isAfter(end)) {
      await this.campaignModel.updateOne(
        { _id: campaign._id },
        {
          $set: { status: 'CERRADA', updatedAt: moment().format('YYYY-MM-DD') },
        },
      );
      campaign.status = 'CERRADA';
    }
  }

  private async checkCampaignVigency(
    campaignId: any,
    company?: string,
    tenantId?: string,
  ) {
    if (!campaignId) {
      throw new BadRequestException(
        'No hay una campaña asociada para realizar esta operación.',
      );
    }

    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign) {
      throw new BadRequestException('La campaña asociada no existe.');
    }
    if (
      (company && campaign.company !== company) ||
      (tenantId && campaign.tenantId !== tenantId)
    ) {
      throw new BadRequestException(
        'La campaña no pertenece a la empresa/tenant del líder.',
      );
    }

    await this.checkAndCloseCampaign(campaign);

    // 1. Validar Estado
    const statusUpper = campaign.status?.toUpperCase();
    if (statusUpper !== 'ABIERTA' && statusUpper !== 'OPEN') {
      throw new BadRequestException(
        'La campaña no está vigente (está cerrada).',
      );
    }

    // 2. Validar Fechas (usando moment para consistencia)
    const now = moment().startOf('day');
    const start = campaign.startDate
      ? moment(campaign.startDate, 'YYYY-MM-DD').startOf('day')
      : null;

    if (start && now.isBefore(start)) {
      throw new BadRequestException('La campaña aún no ha iniciado.');
    }

    return campaign;
  }

  async create(createLeaderDto: CreateLeaderDto, requester?: UserRequester) {
    try {
      const isSuperAdmin = requester?.isSuperAdmin === true;
      const storeCompany = requester?.company;
      const storeTenant = requester?.tenantId;

      let company = storeCompany;
      let tenantId = storeTenant;

      if (isSuperAdmin) {
        company = createLeaderDto.company ?? storeCompany;
        tenantId = createLeaderDto.tenantId;
        if (!tenantId && company === storeCompany) {
          tenantId = storeTenant;
        }
      }

      // Si falta el tenant (por ejemplo, un superadmin apuntando a otra
      // empresa), se resuelve desde la campaña real.
      if ((!company || !tenantId) && createLeaderDto.campaign?._id) {
        const campaign = await this.campaignModel
          .findById(createLeaderDto.campaign._id)
          .lean();
        company = company || campaign?.company;
        tenantId = tenantId || campaign?.tenantId;
      }

      if (!company || !tenantId) {
        throw new BadRequestException(
          'No se pudo resolver la empresa/tenant del líder',
        );
      }
      if (!createLeaderDto.email) {
        throw new BadRequestException(
          'El email es obligatorio para crear el acceso local del líder',
        );
      }

      createLeaderDto.company = company;
      createLeaderDto.tenantId = tenantId;
      createLeaderDto.email = String(createLeaderDto.email)
        .trim()
        .toLowerCase();

      const campaign = await this.checkCampaignVigency(
        createLeaderDto.campaign?._id,
        company,
        tenantId,
      );
      // Se guarda el snapshot real de base de datos, no el que envía el body.
      createLeaderDto.campaign = campaign;

      if (
        requester?._id &&
        mongoose.Types.ObjectId.isValid(String(requester._id))
      ) {
        if (!createLeaderDto.idUser) {
          createLeaderDto.idUser = String(requester._id);
        }
        (createLeaderDto as any).idUserCreacion = String(requester._id);
      }

      const result = new this.leaderModel(createLeaderDto);

      const multilevelData = {
        idInvited: result._id,
        idParentLevel: result._id,
        levelShow: '1',
        profile: `Líder ${result.tipoLider}`,
        level: 1,
        actived: true,
        firstName: result.nombres,
        lastName: result.apellidos,
        whatsapp: result.celular,
        email: result.email,
        policy: true,
        conditions: true,
        company,
        campaign: createLeaderDto.campaign,
      };

      const resultMultilevel = new this.multilevelModel(multilevelData);

      // Guardado secuencial con rollback: si falla el nodo multinivel no debe
      // quedar un líder huérfano ni sin red.
      await result.save();
      try {
        await resultMultilevel.save();
      } catch (error) {
        await this.leaderModel
          .deleteOne({ _id: result._id })
          .exec()
          .catch(() => undefined);
        throw error;
      }

      // El líder es un usuario local con el mismo `_id` para conservar la
      // relación líder <-> usuario y el scoping del dashboard.
      let userAccess: any;
      try {
        userAccess = await this.usersService.createLocalFromLeaderSafe(
          {
            _id: result._id,
            nombres: result.nombres,
            apellidos: result.apellidos,
            email: result.email,
            celular: result.celular,
            telefono: result.telefono,
          },
          requester || { company },
        );
      } catch (error) {
        // Revertimos líder/multinivel si no se pudo crear el acceso local.
        await Promise.allSettled([
          this.leaderModel.deleteOne({ _id: result._id }),
          this.multilevelModel.deleteOne({ _id: resultMultilevel._id }),
        ]);
        throw error;
      }

      return {
        message: 'Leader created successfully',
        statusCode: 201,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          idLeader: result._id,
          idMultilevel: resultMultilevel._id,
          multilevelMessage: 'Multilevel created successfully',
          multilevel: resultMultilevel,
          userMessage: userAccess?.created
            ? 'Local user created successfully'
            : 'Local user already existed',
          user: userAccess?.user,
          tempPassword: userAccess?.tempPassword,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error.code === 11000) {
        throw new BadRequestException(
          'Duplicate key error: Leader already exists ' +
            JSON.stringify(error.keyValue),
        );
      }
      throw new BadRequestException('Error creating leader: ' + error.message);
    }
  }

  async updateCampaign(company: string, campaign: UpdateCampaignDto) {
    try {
      const campaignResult = await this.campaignModel
        .findById(campaign._id)
        .lean();

      if (!campaignResult) {
        throw new NotFoundException('Campaign not found');
      }

      await this.checkAndCloseCampaign(campaignResult);

      if (campaignResult.status === 'CERRADA') {
        throw new BadRequestException(
          'No se puede actualizar porque la campaña está cerrada',
        );
      }
      // Actualiza todos los líderes de la compañía con la campaña
      const result = await this.leaderModel.updateMany(
        { company: company }, // Filtro: líderes de esa compañía
        { $set: { campaign: campaignResult } }, // Actualización: asignar la campaña completa obtenida de base de datos
        { runValidators: true },
      );

      // Si no se modificó ningún documento
      if (result.matchedCount === 0) {
        throw new NotFoundException('No leaders found for this company');
      }

      return {
        message: 'Leaders configured successfully',
        statusCode: 200,
        status: 'Success',
        data: {
          matched: result.matchedCount,
          modified: result.modifiedCount,
        },
        meta: {
          updatedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      throw new BadRequestException('Error updating Leaders: ' + error.message);
    }
  }

  async updateCampaignByLeader(_id: string, campaign: UpdateCampaignDto) {
    try {
      const campaignResult = await this.campaignModel
        .findById(campaign._id)
        .lean();

      if (!campaignResult) {
        throw new NotFoundException('Campaign not found');
      }

      await this.checkAndCloseCampaign(campaignResult);

      if (campaignResult.status === 'CERRADA') {
        throw new BadRequestException(
          'No se puede actualizar porque la campaña está cerrada',
        );
      }

      const result = await this.leaderModel.findByIdAndUpdate(
        _id, // ID del líder a actualizar
        { $set: { campaign: campaignResult } }, // Asigna la campaña completa de base de datos
        {
          new: true, // Devuelve el documento actualizado
          runValidators: true, // Aplica validaciones del schema
          lean: true,
        },
      );

      if (!result) {
        throw new NotFoundException('Leader not found');
      }

      return {
        message: 'Leader campaign updated successfully',
        statusCode: 200,
        status: 'Success',
        data: result,
        meta: {
          updatedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      throw new BadRequestException(
        'Error updating leader campaign: ' + error.message,
      );
    }
  }

  async transferCampaign(
    company: string,
    sourceCampaignId: string,
    targetCampaign: UpdateCampaignDto,
  ) {
    try {
      const campaignResult = await this.campaignModel
        .findById(targetCampaign._id)
        .lean();

      if (!campaignResult) {
        throw new NotFoundException('Campaign not found');
      }

      await this.checkAndCloseCampaign(campaignResult);

      if (campaignResult.status === 'CERRADA') {
        throw new BadRequestException(
          'No se puede transferir porque la campaña destino está cerrada',
        );
      }

      const query: any = { company: company };
      if (mongoose.Types.ObjectId.isValid(sourceCampaignId)) {
        query['campaign._id'] = {
          $in: [
            sourceCampaignId,
            new mongoose.Types.ObjectId(sourceCampaignId),
          ],
        };
      } else {
        query['campaign._id'] = sourceCampaignId;
      }

      const result = await this.leaderModel.updateMany(
        query,
        { $set: { campaign: campaignResult } }, // Asigna la campaña completa de base de datos
        { runValidators: true },
      );

      return {
        message: 'Leaders transferred successfully',
        statusCode: 200,
        status: 'Success',
        data: {
          matched: result.matchedCount,
          modified: result.modifiedCount,
        },
      };
    } catch (error) {
      throw new BadRequestException(
        'Error transferring leaders: ' + error.message,
      );
    }
  }

  async findByAutocomplete(autocomplete: string, company: string) {
    try {
      const regex = new RegExp(autocomplete, 'i');
      const result = await this.leaderModel
        .find({
          company: company,
          $or: [
            { nombres: regex },
            { apellidos: regex },
            { numeroDocumento: regex },
          ],
        })
        .select('_id nombres apellidos numeroDocumento celular')
        .limit(15)
        .lean();

      if (!result) {
        throw new NotFoundException('Leader not found by search query');
      }

      return {
        message: 'Leaders found',
        statusCode: 200,
        status: 'Success',
        data: result,
        meta: {
          totalData: result.length,
        },
      };
    } catch (error) {
      throw new BadRequestException('Error finding leaders: ' + error.message);
    }
  }

  async findAll() {
    const result = await this.leaderModel.find().lean();
    if (!result || result.length === 0) {
      throw new NotFoundException('No leader found');
    }
    return {
      message: 'Leaders found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
      },
    };
  }

  async findOne(id: string) {
    const result = await this.leaderModel.findById(id).lean();
    if (!result) {
      throw new NotFoundException('Leader not found by id');
    }
    return {
      message: 'Leader found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: 1,
      },
    };
  }

  async findByEmail(email: string) {
    const result = await this.leaderModel.findOne({ email: email }).lean();
    if (!result) {
      throw new NotFoundException('Leader not found by email');
    }
    return {
      message: 'Leader found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: 1,
      },
    };
  }

  async findByPage(
    from?: number,
    limit?: number,
    global?: any,
    filters?: any,
    company?: string,
  ) {
    const query: any = {
      company: company,
    };

    // Búsqueda global en varios campos
    if (global) {
      query.$or = [
        { nombres: new RegExp(global, 'i') },
        { apellidos: new RegExp(global, 'i') },
        { numeroDocumento: new RegExp(global, 'i') },
        { celular: new RegExp(global, 'i') },
        { email: new RegExp(global, 'i') },
      ];
    }

    const skipNumber = from && from >= 0 ? from : 0;
    const limitNumber = limit && limit > 0 ? limit : 100;
    const leaders = await this.leaderModel
      .find(query)
      .skip(skipNumber)
      .limit(limitNumber)
      .lean();
    const totalData = await this.leaderModel.countDocuments(query);
    return {
      statusCode: 200,
      status: 'Success',
      message: 'Leaders found',
      data: leaders,
      meta: {
        totalData: totalData,
      },
    };
  }

  async findByGeo(
    department: string,
    city: string,
    campaign: string,
    company: string,
  ) {
    let query: any = {};

    if (company) {
      query = { company: company, 'campaign.name': campaign };
    }

    if (department) {
      query.departamento = department;
    }

    if (city) {
      query.ciudad = city;
    }

    const results = await this.leaderModel.find(query).lean();

    const data = results.map((geo: any) => ({
      lat: geo.lat,
      lng: geo.lng,
      nombre: `${geo.nombres} ${geo.apellidos}`.trim(), // <-- así creas 'nombre'
      weight: Number(geo.numeroVotantes) || 1,
    }));

    if (!results || results.length === 0) {
      throw new NotFoundException('No leaders found for the given location');
    }

    return {
      statusCode: 200,
      status: 'Success',
      message: 'Leaders found by geographic location',
      data,
      meta: {
        totalData: data.length,
      },
    };
  }

  async findAllLeaders(idCampaign: string, query: string) {
    try {
      const matchStage: any = {};

      if (idCampaign) {
        if (mongoose.Types.ObjectId.isValid(idCampaign)) {
          matchStage['campaign._id'] = {
            $in: [idCampaign, new mongoose.Types.ObjectId(idCampaign)],
          };
        } else {
          matchStage['campaign._id'] = idCampaign;
        }
      }

      const trimmedQuery = query ? query.trim() : '';

      if (trimmedQuery) {
        matchStage.$or = [
          { nombres: new RegExp(trimmedQuery, 'i') },
          { apellidos: new RegExp(trimmedQuery, 'i') },
          { numeroDocumento: new RegExp(trimmedQuery, 'i') },
          { celular: new RegExp(trimmedQuery, 'i') },
          { email: new RegExp(trimmedQuery, 'i') },
        ];
      }

      const leaders = await this.leaderModel.aggregate([
        { $match: matchStage },
        {
          $lookup: {
            from: 'multilevels',
            localField: '_id',
            foreignField: 'idParentLevel',
            as: 'folowers',
          },
        },
        {
          $project: {
            _id: 1,
            nombres: 1,
            apellidos: 1,
            celular: 1,
            email: 1,
            folowers: {
              $map: {
                input: '$folowers',
                as: 'f',
                in: {
                  _id: '$$f._id',
                  firstName: '$$f.firstName',
                  lastName: '$$f.lastName',
                  whatsapp: '$$f.whatsapp',
                  email: '$$f.email',
                  profile: '$$f.profile',
                },
              },
            },
          },
        },
      ]);

      return {
        statusCode: 200,
        status: 'Success',
        message: 'Leaders found',
        data: leaders,
        meta: {
          totalData: leaders.length,
        },
      };
    } catch (error) {
      throw new BadRequestException('Error finding leaders: ' + error.message);
    }
  }

  async update(id: string, updateLeaderDto: UpdateLeaderDto) {
    const existingLeader = await this.leaderModel.findById(id).lean();
    if (!existingLeader) {
      throw new NotFoundException('Leader not found');
    }

    // Editar el perfil del líder no debe depender de que la campaña siga
    // abierta. Solo se valida la vigencia si realmente se está asignando o
    // cambiando la campaña.
    const currentCampaignId = existingLeader.campaign?._id;
    const targetCampaignId = updateLeaderDto.campaign?._id;
    if (
      targetCampaignId &&
      String(targetCampaignId) !== String(currentCampaignId ?? '')
    ) {
      const campaign = await this.checkCampaignVigency(
        targetCampaignId,
        existingLeader.company,
        existingLeader.tenantId,
      );
      updateLeaderDto.campaign = campaign;
    }

    if (updateLeaderDto.email) {
      await this.usersService.assertLeaderUserEmailAvailable(
        id,
        updateLeaderDto.email,
      );
    }

    try {
      const update: any = { ...updateLeaderDto };
      delete update.company;
      delete update.tenantId;
      if (update.email) {
        update.email = String(update.email).trim().toLowerCase();
      }

      const result = await this.leaderModel.findByIdAndUpdate(id, update, {
        new: true,
        runValidators: true,
        lean: true,
      });
      if (!result) {
        throw new NotFoundException('Leader not found');
      }

      // Regla bidireccional: el líder siempre tiene su usuario local y ambos
      // quedan sincronizados.
      const sync = await this.usersService.syncLeaderToUser(result);

      return {
        message: 'Leader updated successfully',
        statusCode: 200,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          updatedAt: new Date().toISOString(),
          id: result._id,
          localUserCreated: sync.created,
          tempPassword: sync.tempPassword,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error.code === 11000) {
        throw new BadRequestException(
          'Duplicate key error: Leader already exists ' +
            JSON.stringify(error.keyValue),
        );
      }
      throw new BadRequestException('Error updating leader: ' + error.message);
    }
  }

  /**
   * Aprovisiona (o resetea) el acceso local de un líder existente. Devuelve la
   * contraseña temporal para que el administrador la entregue.
   */
  async ensureLocalAccess(id: string, requester: UserRequester) {
    const leader = await this.leaderModel.findById(id).lean();
    if (!leader) {
      throw new NotFoundException('Leader not found');
    }

    const access = await this.usersService.ensureLeaderLocalAccess(
      {
        ...leader,
        nombres: leader.nombres,
        apellidos: leader.apellidos,
        celular: leader.celular,
        telefono: leader.telefono,
      },
      requester,
    );

    return {
      message: access.created
        ? 'Acceso local creado exitosamente'
        : 'Contraseña temporal generada exitosamente',
      statusCode: 200,
      status: 'Success',
      data: {
        user: access.user,
        tempPassword: access.tempPassword,
      },
      meta: { totalData: 1, created: access.created },
    };
  }

  async remove(id: string) {
    const existingLeader = await this.leaderModel.findById(id).lean();
    if (!existingLeader) {
      throw new NotFoundException('Leader not found');
    }

    try {
      // La campaña puede estar cerrada: eliminar un líder no debe bloquearse
      // por la vigencia de la campaña.
      const result = await this.leaderModel.findByIdAndDelete(id).lean();
      if (!result) {
        throw new NotFoundException('Leader not found');
      }

      // La red del líder es un árbol: además del nodo raíz hay seguidores en
      // niveles 2, 3, 4... Se eliminan todos para no dejar nodos huérfanos.
      const multilevelNodes: any[] = [];
      const visited = new Set<string>();
      let frontier = [String(id)];
      while (frontier.length > 0) {
        const children = await this.multilevelModel
          .find({ idParentLevel: { $in: frontier } })
          .lean()
          .exec();
        const next: string[] = [];
        for (const child of children) {
          const childId = String(child._id);
          if (visited.has(childId)) continue;
          visited.add(childId);
          multilevelNodes.push(child);
          next.push(childId);
        }
        frontier = next;
      }
      const resultMultilevel = multilevelNodes.find(
        (node) =>
          String(node.idInvited) === String(id) &&
          String(node.idParentLevel) === String(id),
      );
      if (multilevelNodes.length > 0) {
        await this.multilevelModel
          .deleteMany({ _id: { $in: multilevelNodes.map((node) => node._id) } })
          .exec();
      }

      let deleteFoto: any = null;
      if (result.uuidFoto) {
        try {
          deleteFoto = await this.deleteProfileFoto(result.uuidFoto);
        } catch (error: any) {
          // La foto es un recurso externo: su fallo no debe impedir borrar el
          // registro local ni dejar la operación a medias.
          this.logger.warn(
            `No se pudo eliminar la foto del líder ${id}: ${error?.message}`,
          );
        }
      }

      // Limpia referencias en eventos y campañas para no dejar IDs huérfanos.
      const idsToPull = [String(id)];
      for (const node of multilevelNodes) {
        idsToPull.push(String(node._id));
      }
      const scope = {
        company: existingLeader.company,
        tenantId: existingLeader.tenantId,
      };

      const eventsCleanup = await this.leaderModel.db
        .collection('events')
        .updateMany(
          {
            ...scope,
            $or: [
              { assignedLeaderIds: { $in: idsToPull } },
              { 'attendance.attendeeId': { $in: idsToPull } },
            ],
          },
          {
            $pull: {
              assignedLeaderIds: { $in: idsToPull },
              attendance: { attendeeId: { $in: idsToPull } },
            },
          } as any,
        );

      const campaignsCleanup = await this.campaignModel.updateMany(scope, {
        $pull: { leaders: id },
      });

      await this.usersService.deactivateLeaderUser(id);

      return {
        message: 'Leader deleted successfully',
        statusCode: 200,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          deleteImgProfile: deleteFoto,
          deletedAt: new Date().toISOString(),
          id: result._id,
          idMultilevel: resultMultilevel?._id ?? null,
          multilevel: resultMultilevel ?? null,
          multilevelDeleted: multilevelNodes.length,
          eventsUpdated: eventsCleanup.modifiedCount,
          campaignsUpdated: campaignsCleanup.modifiedCount,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Error deleting leader: ' + error.message);
    }
  }

  async updateProfilePhoto(
    id: string,
    file: Express.Multer.File,
  ): Promise<any> {
    // 1. Reenviar archivo a API externa (documentstorate)
    const externalResponse = await this.forwardToExternalAPI(file);
    // 2. Guardar solo la URL en MongoDB
    const result = await this.leaderModel.findByIdAndUpdate(
      id,
      {
        urlFoto: externalResponse[0].url, // URL devuelta por API externa
        originalNameFoto: externalResponse[0].original_filename,
        uuidFoto: externalResponse[0].uuid,
      },
      { new: true, lean: true },
    );

    return {
      message: 'Leaders foto upload successfully',
      statusCode: 200,
      status: 'Success',
      data: [result],
      meta: {
        updatedAt: new Date().toISOString(),
        urlFoto: externalResponse[0].url, // URL devuelta por API externa
        originalNameFoto: externalResponse[0].originalName,
      },
    };
  }

  async deleteProfileFoto(uuid: string) {
    const response = await firstValueFrom(
      this.http.delete(`${this.STORAGE_API_URL}/images/${uuid}`),
    );

    return response.data;
  }

  private async forwardToExternalAPI(file: Express.Multer.File): Promise<any> {
    const formData = new FormData();
    const uint8Array = new Uint8Array(file.buffer);
    const blob = new Blob([uint8Array], {
      type: file.mimetype || 'application/octet-stream',
    });

    formData.append('images', blob, file.originalname);

    const response = await firstValueFrom(
      this.http.post(`${this.STORAGE_API_URL}/upload-images`, formData),
    );

    return response.data; // { url: "https://cdn.documentstorate.com/xxx.jpg" }
  }
}
