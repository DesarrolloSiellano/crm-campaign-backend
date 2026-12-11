import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';
import { InjectModel } from '@nestjs/mongoose';
import { Campaign } from './entities/campaign.entity';
import { CampaignConfig } from './entities/campaign-config.entity';
import { Model } from 'mongoose';
import moment from 'moment';
import { tenantLocalStorage } from '../core/database/tenant.context';
@Injectable()
export class CampaignsService {
  constructor(
    @InjectModel('Campaign') private readonly campaignModel: Model<Campaign>,
    @InjectModel('CampaignConfig')
    private readonly configModel: Model<CampaignConfig>,
  ) {}
  async create(createCampaignDto: CreateCampaignDto) {
    try {
      const store = tenantLocalStorage.getStore();
      if (store && !store.isSuperAdmin) {
        createCampaignDto.company = store.companyId;
        createCampaignDto.tenantId = store.tenantId;
      } else if (store?.isSuperAdmin) {
        const company = createCampaignDto.company ?? store.companyId;
        let tenantId = createCampaignDto.tenantId;
        if (!tenantId && company === store.companyId) {
          tenantId = store.tenantId;
        }
        createCampaignDto.company = company;
        if (tenantId) createCampaignDto.tenantId = tenantId;
      }

      if (!createCampaignDto.company || !createCampaignDto.tenantId) {
        throw new BadRequestException(
          'No se pudo resolver la empresa/tenant de la campaña',
        );
      }

      const result = new this.campaignModel(createCampaignDto);
      await result.save();

      if (!result) {
        return {
          message: 'Campaign not created',
          statusCode: 400,
          status: 'Error',
        };
      }

      // Cada vez que se crea una campaña, se auto-configura como activa por
      // defecto usando la identidad real que quedó guardada (no el body).
      await this.setActiveCampaign(
        result.company,
        result._id.toString(),
        result.tenantId,
      );

      return {
        message: 'Campaign created successfully',
        statusCode: 201,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          createdAt: moment().toISOString(),
          updatedAt: moment().toISOString(),
          idCampaign: result._id,
        },
      };
    } catch (error) {
      throw new BadRequestException(
        'Error creating Campaign: ' + error.message,
      );
    }
  }

  async findAll() {
    await this.autoCloseExpiredCampaigns();
    const result = await this.campaignModel.find().lean();
    if (!result || result.length === 0) {
      throw new NotFoundException('No Campaign found');
    }
    return {
      message: 'Campaign found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
      },
    };
  }

  async findByCompany(company: string) {
    await this.autoCloseExpiredCampaigns();
    const result = await this.campaignModel.find({ company: company }).lean();

    if (!result) {
      throw new NotFoundException('Campaign not found by company');
    }
    return {
      message: 'Campaign found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: 1,
      },
    };
  }

  async findByAutocomplete(
    autocomplete: string,
    company: string,
    status?: string,
  ) {
    await this.autoCloseExpiredCampaigns();
    const query: any = {
      company: company,
      name: new RegExp(autocomplete, 'i'),
    };
    if (status) {
      query.status = status;
    }

    const result = await this.campaignModel
      .find(query)
      .select('_id name status startDate endDate')
      .limit(15)
      .lean();
    if (!result) {
      throw new NotFoundException('Campaign not found by name');
    }
    return {
      message: 'Campaign found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
      },
    };
  }

  async findCampaignByLeader(leaderId: string) {
    await this.autoCloseExpiredCampaigns();
    const campaign = await this.campaignModel
      .findOne({
        status: 'ABIERTA',
        leaders: leaderId,
      })
      .populate('leaders')
      .lean();

    if (!campaign) {
      throw new NotFoundException('No open campaign found for this leader');
    }

    return {
      message: 'Campaign found',
      statusCode: 200,
      status: 'Success',
      data: campaign,
      meta: { totalData: 1 },
    };
  }

  async findOne(id: string) {
    await this.autoCloseExpiredCampaigns();
    const result = await this.campaignModel.findById(id).lean();
    if (!result) {
      throw new NotFoundException('Campaign not found by id');
    }
    return {
      message: 'Campaigns found',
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
    await this.autoCloseExpiredCampaigns();
    const query: any = {
      company: company,
    };

    // Búsqueda global en varios campos
    if (global) {
      query.$or = [
        { name: new RegExp(global, 'i') },
        { company: new RegExp(global, 'i') },
        { description: new RegExp(global, 'i') },
        { status: new RegExp(global, 'i') },
        { startDate: new RegExp(global, 'i') },
        { endDate: new RegExp(global, 'i') },
      ];
    }

    const skipNumber = from && from >= 0 ? from : 0;
    const limitNumber = limit && limit > 0 ? limit : 100;
    const leaders = await this.campaignModel
      .find(query)
      .skip(skipNumber)
      .limit(limitNumber)
      .lean();
    const totalData = await this.campaignModel.countDocuments(query);
    return {
      statusCode: 200,
      status: 'Success',
      message: 'Campaigns found',
      data: leaders,
      meta: {
        totalData: totalData,
      },
    };
  }

  async update(id: string, updateCampaignDto: UpdateCampaignDto) {
    try {
      const update: any = { ...updateCampaignDto };
      delete update.company;
      delete update.tenantId;

      const result = await this.campaignModel.findByIdAndUpdate(id, update, {
        new: true,
        runValidators: true,
        lean: true,
      });
      if (!result) {
        throw new NotFoundException('Campaign not found');
      }
      if (!id) {
        throw new BadRequestException('id is required param');
      }
      return {
        message: 'Campaign updated successfully',
        statusCode: 200,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          updatedAt: new Date().toISOString(),
          id: result._id,
        },
      };
    } catch (error) {
      throw new BadRequestException(
        'Error updating Campaign: ' + error.message,
      );
    }
  }

  async remove(id: string) {
    try {
      const result = await this.campaignModel.findByIdAndDelete(id).lean();
      if (!result) {
        throw new NotFoundException('Campaign not found');
      }
      if (!id) {
        throw new BadRequestException('id is required param');
      }

      return {
        message: 'Campaign deleted successfully',
        statusCode: 200,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          deletedAt: moment().toISOString(),
          id: result._id,
        },
      };
    } catch (error) {
      throw new BadRequestException(
        'Error deleting Campaign: ' + error.message,
      );
    }
  }

  private async autoCloseExpiredCampaigns(): Promise<void> {
    try {
      const todayStr = moment().format('YYYY-MM-DD');
      await this.campaignModel.updateMany(
        {
          status: { $ne: 'CERRADA' },
          endDate: { $lt: todayStr },
        },
        {
          $set: { status: 'CERRADA', updatedAt: todayStr },
        },
      );
    } catch (error) {
      console.error('Error auto-closing expired campaigns:', error);
    }
  }

  async setActiveCampaign(
    company: string,
    campaignId: string,
    tenantId?: string,
  ) {
    try {
      const campaignScope: any = { _id: campaignId, company };
      if (tenantId) campaignScope.tenantId = tenantId;
      const campaign = await this.campaignModel.findOne(campaignScope).lean();
      if (!campaign) {
        throw new NotFoundException(
          'La campaña no existe o no pertenece a la empresa',
        );
      }

      const configScope: any = { company };
      const configSet: any = { campaign: campaign._id, company };
      if (tenantId) {
        configScope.tenantId = tenantId;
        configSet.tenantId = tenantId;
      }

      await this.configModel.findOneAndUpdate(
        configScope,
        { $set: configSet },
        { upsert: true, new: true, runValidators: true },
      );

      return {
        message: 'Active campaign configured successfully',
        statusCode: 200,
        status: 'Success',
        data: campaign,
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException(
        'Error setting active campaign: ' + error.message,
      );
    }
  }

  async getActiveCampaign(company: string, tenantId?: string) {
    try {
      const configQuery: any = { company };
      if (tenantId) configQuery.tenantId = tenantId;

      const config = await this.configModel
        .findOne(configQuery)
        .populate('campaign')
        .lean();
      if (!config || !config.campaign) {
        // Buscar la campaña abierta o más reciente como fallback por defecto
        const campaignQuery: any = { company, status: 'ABIERTA' };
        if (tenantId) campaignQuery.tenantId = tenantId;
        const firstCampaign = await this.campaignModel
          .findOne(campaignQuery)
          .sort({ createdAt: -1 })
          .lean();
        if (firstCampaign) {
          await this.configModel.create({
            company,
            tenantId: firstCampaign.tenantId,
            campaign: firstCampaign._id,
          });
          return {
            message: 'Active campaign loaded (default)',
            statusCode: 200,
            status: 'Success',
            data: firstCampaign,
          };
        }
        throw new NotFoundException(
          'No active campaign configured and no default campaign found',
        );
      }
      return {
        message: 'Active campaign config loaded',
        statusCode: 200,
        status: 'Success',
        data: config.campaign,
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException(
        'Error loading active campaign: ' + error.message,
      );
    }
  }
}
