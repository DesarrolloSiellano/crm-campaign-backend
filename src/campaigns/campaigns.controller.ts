import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  Query,
  UseGuards,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';
import { JwtAuthGuard } from '../core/guards/jwt-auth.guard';
import { RolesGuard } from '../core/guards/roles.guard';

@Controller('campaigns')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}
  @Post()
  create(@Body() createCampaignDto: CreateCampaignDto) {
    return this.campaignsService.create(createCampaignDto);
  }

  @Get()
  findAll() {
    return this.campaignsService.findAll();
  }

  @Get('findByCompany')
  findByCompany(@Req() req: any) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    return this.campaignsService.findByCompany(user.company);
  }

  @Get('findByAutocomplete')
  findByAutocomplete(
    @Req() req: any,
    @Query('name') name: string,
    @Query('status') status?: string,
  ) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    return this.campaignsService.findByAutocomplete(name, user.company, status);
  }

  @Get('findByPage')
  findByPage(
    @Req() req: any,
    @Query('from') from?: number,
    @Query('limite') limite?: number,
    @Query('global') global?: string,
    @Query('filters') filters?: string,
  ) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    // Convierte from y limite a número, o usa valores por defecto
    const fromNumber = from !== undefined ? Number(from) : 0;
    const limiteNumber = limite !== undefined ? Number(limite) : 10;
    return this.campaignsService.findByPage(
      fromNumber,
      limiteNumber,
      global,
      filters,
      user.company,
    );
  }

  @Get('active-config')
  getActiveCampaign(@Req() req: any) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    return this.campaignsService.getActiveCampaign(user.company, user.tenantId);
  }

  @Post('active-config')
  setActiveCampaign(@Req() req: any, @Body('campaignId') campaignId: string) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    if (!user.isAdmin && !user.isSuperAdmin) {
      throw new UnauthorizedException(
        'Only administrators can configure the active campaign',
      );
    }
    return this.campaignsService.setActiveCampaign(
      user.company,
      campaignId,
      user.tenantId,
    );
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.campaignsService.findOne(id);
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() updateCampaignDto: UpdateCampaignDto,
  ) {
    return this.campaignsService.update(id, updateCampaignDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.campaignsService.remove(id);
  }
}
