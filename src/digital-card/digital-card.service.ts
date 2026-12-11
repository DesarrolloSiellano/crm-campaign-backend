import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DigitalCard,
  DigitalCardDocument,
} from './schemas/digital-card.schema';
import { CreateDigitalCardDto } from './dto/create-digital-card.dto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { tenantLocalStorage } from '../core/database/tenant.context';

@Injectable()
export class DigitalCardService {
  constructor(
    @InjectModel(DigitalCard.name)
    private digitalCardModel: Model<DigitalCardDocument>,
  ) {}

  async upsert(createDigitalCardDto: CreateDigitalCardDto): Promise<any> {
    const store = tenantLocalStorage.getStore();
    let company: string | undefined;
    let tenantId: string | undefined;

    if (store?.isSuperAdmin) {
      company = createDigitalCardDto.company ?? store.companyId;
      tenantId = createDigitalCardDto.tenantId;
      if (!tenantId && company === store.companyId) {
        tenantId = store.tenantId;
      }
    } else {
      company = store?.companyId ?? createDigitalCardDto.company;
      tenantId = store?.tenantId;
    }

    if (!company || !tenantId) {
      throw new BadRequestException(
        'No se pudo resolver la empresa/tenant del carnet digital',
      );
    }

    const updateData: any = { ...createDigitalCardDto };
    delete updateData.company;
    delete updateData.tenantId;
    const filter: any = { company, tenantId };

    const updatedCard = await this.digitalCardModel
      .findOneAndUpdate(
        filter,
        { $set: { ...updateData, company, tenantId } },
        { new: true, upsert: true, setDefaultsOnInsert: true, lean: true },
      )
      .exec();

    return {
      message: 'Digital card configured successfully',
      statusCode: 200,
      status: 'Success',
      data: [updatedCard as DigitalCard],
      meta: {
        totalData: 1,
      },
    };
  }

  async findByCompany(company: string, tenantId?: string): Promise<any> {
    const filter: any = { company };
    if (tenantId) filter.tenantId = tenantId;
    const card = await this.digitalCardModel.findOne(filter).lean().exec();

    const resultCard =
      card ||
      ({
        company,
        headerBackground: '#33528b',
        headerTextColor: '#dde6f4',
        footerBackground: '#33528b',
        footerTextColor: '#ffffff',
        borderColor: '#33528b',
        borderRadius: 16,
        borderType: 'rounded',
        showHologram: false,
      } as DigitalCard);

    return {
      message: 'Digital card found',
      statusCode: 200,
      status: 'Success',
      data: [resultCard],
      meta: {
        totalData: 1,
      },
    };
  }
}
