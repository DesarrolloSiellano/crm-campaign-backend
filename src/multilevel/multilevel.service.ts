import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateMultilevelDto } from './dto/create-multilevel.dto';
import { UpdateMultilevelDto } from './dto/update-multilevel.dto';

import { Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { Multilevel } from './entities/multilevel.entity';
import { Leader } from 'src/leaders/entities/leader.entity';

@Injectable()
export class MultilevelService {
  constructor(
    @InjectModel('Multilevel')
    private readonly multilevelModel: Model<Multilevel>,
    @InjectModel('Leader')
    private readonly leaderModel: Model<Leader>,
  ) {}
  async create(createMultilevelDto: CreateMultilevelDto) {
    try {
      createMultilevelDto.level = createMultilevelDto.level + 1;

      if (createMultilevelDto.level === 1) {
        createMultilevelDto.levelShow = '1';
      }

      if (createMultilevelDto.level === 2) {
        createMultilevelDto.levelShow = '2';
      }

      if (createMultilevelDto.level === 3) {
        createMultilevelDto.levelShow = '3';
      }

      if (createMultilevelDto.level === 4 || createMultilevelDto.level > 4) {
        createMultilevelDto.levelShow = '4';
      }

      const leader = await this.leaderModel
        .findOne({
          _id: createMultilevelDto.idParentLevel,
        })
        .lean();

      if (!leader) {
        throw new NotFoundException(
          'El líder padre no existe o no pertenece a la empresa',
        );
      }
      if (!leader.company || !leader.tenantId) {
        throw new BadRequestException(
          'El líder padre no tiene empresa/tenant configurado',
        );
      }

      // El invitado hereda siempre la identidad del líder padre, incluso en el
      // flujo público de invitación por QR (donde no hay JWT).
      createMultilevelDto.campaign = leader.campaign || {};
      createMultilevelDto.company = leader.company;
      createMultilevelDto.tenantId = leader.tenantId;

      const result = new this.multilevelModel(createMultilevelDto);
      await result.save();

      if (!result) {
        throw new NotFoundException('Multilevel not created');
      }

      return {
        message: 'Multilevel created successfully',
        statusCode: 201,
        status: 'Success',
        data: [result],
        meta: {
          totalData: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          id: result._id,
        },
      };
    } catch (error) {
      if (error.code === 11000) {
        throw new BadRequestException(
          'Duplicate key error: Follower already exists ' +
            JSON.stringify(error.keyValue),
        );
      }
      throw new BadRequestException(
        'Error creating Follower: ' + error.message,
      );
    }
  }

  async findAll() {
    const result = await this.multilevelModel.find().lean();
    if (!result || result.length === 0) {
      throw new NotFoundException('No multilevel found');
    }

    return {
      message: 'Multilevel found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
      },
    };
  }

  async findOne(id: string) {
    const result = await this.multilevelModel.findById(id).lean();
    if (!result) {
      throw new NotFoundException('Multilevel not found by id');
    }
    return {
      message: 'Multilevel found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: 1,
      },
    };
  }

  async findByWhatsapp(whatsapp: string) {
    const result = await this.multilevelModel.findOne({ whatsapp }).lean();
    if (!result) {
      throw new NotFoundException('Multilevel not found by whatsapp');
    }
    return {
      message: 'Multilevel found',
      statusCode: 200,
      status: 'Success',
      data: [result],
      meta: {
        totalData: 1,
        idMultilevel: result._id,
      },
    };
  }

  async findByWhatsapps(whatsapps: string[]) {
    const result = await this.multilevelModel
      .find({
        whatsapp: { $in: whatsapps },
      })
      .lean();

    if (!result.length) {
      throw new NotFoundException('Multilevel not found by whatsapps');
    }

    return {
      message: 'Multilevels found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
        idsMultilevel: result.map((item) => item._id),
      },
    };
  }

  async findByEmail(email: string) {
    const result = await this.multilevelModel.findOne({ email }).lean();
    if (!result) {
      throw new NotFoundException('Multilevel not found by email');
    }
    return {
      message: 'Multilevel found',
      statusCode: 200,
      status: 'Success',
      data: [result],
      meta: {
        totalData: 1,
        idMultilevel: result._id,
      },
    };
  }

  async findByEmails(emails: string[]) {
    const result = await this.multilevelModel
      .find({
        email: { $in: emails },
      })
      .lean();

    if (!result.length) {
      throw new NotFoundException('Multilevel not found by emails');
    }

    return {
      message: 'Multilevels found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
        idsMultilevel: result.map((item) => item._id),
      },
    };
  }

  async findByGeo(
    department: string,
    city: string,
    campaign: string,
    company: string,
    idParentLevel: string,
  ) {
    let query: any = {};

    if (company) {
      query = { company: company, 'campaign.name': campaign };
    }

    if (idParentLevel && idParentLevel !== '') {
      query.idParentLevel = idParentLevel;
    }

    if (department) {
      query.state = department;
    }

    if (city) {
      query.city = city;
    }

    const results = await this.multilevelModel.find(query).lean();

    // Mapear solo los campos deseados y concatenar nombre completo
    const data = results.map((geo: any) => ({
      lat: geo.lat,
      lng: geo.lng,
      nombre: `${geo.firstName} ${geo.lastName}`.trim(), // <-- así creas 'nombre'
    }));

    if (!results || results.length === 0) {
      throw new NotFoundException('No followers found for the given location');
    }

    return {
      statusCode: 200,
      status: 'Success',
      message: 'followers found by geographic location',
      data,
      meta: {
        totalData: data.length,
      },
    };
  }

  async findByIdParentLevel(id: string) {
    const result = await this.multilevelModel
      .find({ idParentLevel: id })
      .lean();
    if (!result || result.length === 0) {
      throw new NotFoundException('Multilevel not found by idParentLevel');
    }
    return {
      message: 'Multilevel found',
      statusCode: 200,
      status: 'Success',
      data: result,
      meta: {
        totalData: result.length,
      },
    };
  }

  async findByPage(
    from?: number,
    limit?: number,
    global?: any,
    filters?: any,
    idParentLevel?: string,
    user?: any,
  ) {
    const query: any = {
      company: user.company,
      level: { $ne: 1 }, // <-- Filtro: level diferente de 1
    };

    if (
      idParentLevel &&
      idParentLevel !== '' &&
      idParentLevel !== 'undefined' &&
      !user.isAdmin &&
      !user.isSuperAdmin
    ) {
      query.idParentLevel = idParentLevel;
    }

    // Búsqueda global en varios campos
    if (global) {
      query.$or = [
        { firstName: new RegExp(global, 'i') },
        { lastName: new RegExp(global, 'i') },
        { whatsapp: new RegExp(global, 'i') },
        { showLevel: new RegExp(global, 'i') },
        { email: new RegExp(global, 'i') },
      ];
    }

    const skipNumber = from && from >= 0 ? from : 0;
    const limitNumber = limit && limit > 0 ? limit : 100;
    const followers = await this.multilevelModel
      .find(query)
      .skip(skipNumber)
      .limit(limitNumber)
      .lean();
    const totalData = await this.multilevelModel.countDocuments(query);

    return {
      statusCode: 200,
      status: 'Success',
      message: 'followers found',
      data: followers,
      meta: {
        totalData: totalData,
      },
    };
  }

  async update(id: string, updateMultilevelDto: UpdateMultilevelDto) {
    try {
      const update: any = { ...updateMultilevelDto };
      delete update.company;
      delete update.tenantId;

      const result = await this.multilevelModel.findByIdAndUpdate(id, update, {
        new: true,
        runValidators: true,
        lean: true,
      });
      if (!result) {
        throw new NotFoundException('Multilevel not found');
      }
      return {
        message: 'Multilevel updated successfully',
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
      if (error.code === 11000) {
        throw new BadRequestException(
          'Duplicate key error: Multilevel already exists ' +
            JSON.stringify(error.keyValue),
        );
      }
      throw new BadRequestException(
        'Error updating multilevel: ' + error.message,
      );
    }
  }

  async remove(id: string) {
    const result = await this.multilevelModel.findByIdAndDelete(id).lean();
    if (!result) {
      throw new NotFoundException('Multilevel not found');
    }
    return {
      message: 'Multilevel deleted successfully',
      statusCode: 200,
      status: 'Success',
      data: [result],
      meta: {
        totalData: 1,
        deletedAt: new Date().toISOString(),
        id: result._id,
      },
    };
  }
}
