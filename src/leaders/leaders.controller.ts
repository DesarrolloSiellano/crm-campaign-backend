import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Query,
  Put,
  UseGuards,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { LeadersService } from './leaders.service';
import { CreateLeaderDto } from './dto/create-leader.dto';
import { UpdateLeaderDto } from './dto/update-leader.dto';
import { JwtAuthGuard } from '../core/guards/jwt-auth.guard';
import { RolesGuard } from '../core/guards/roles.guard';
import { Roles } from '../core/decorators/roles.decorator';
import { ROLES } from '../core/constants/roles';
import { UpdateCampaignDto } from 'src/campaigns/dto/update-campaign.dto';
import { FileInterceptor } from '@nestjs/platform-express';

//TODO: organizar la documentacion swagger
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('leaders')
export class LeadersController {
  constructor(private readonly leadersService: LeadersService) {}

  @Post()
  create(@Body() createLeaderDto: CreateLeaderDto, @Req() req: any) {
    return this.leadersService.create(createLeaderDto, req.user);
  }

  @Post(':id/local-access')
  @Roles(ROLES.ADM, ROLES.USR)
  ensureLocalAccess(@Param('id') id: string, @Req() req: any) {
    return this.leadersService.ensureLocalAccess(id, req.user);
  }

  @Post('updateCampaign')
  updateCampaign(
    @Req() req: any,
    @Query('company') company: string,
    @Body() campaign: UpdateCampaignDto,
  ) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    const scopedCompany = user.isSuperAdmin
      ? company || user.company
      : user.company;
    return this.leadersService.updateCampaign(scopedCompany, campaign);
  }

  @Post('updateCampaignByLeader')
  updateCampaignByLeader(
    @Query('id') id: string,
    @Body() campaign: UpdateCampaignDto,
  ) {
    return this.leadersService.updateCampaignByLeader(id, campaign);
  }

  @Post('transferCampaign')
  transferCampaign(
    @Req() req: any,
    @Query('sourceCampaignId') sourceCampaignId: string,
    @Body() targetCampaign: UpdateCampaignDto,
  ) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    return this.leadersService.transferCampaign(
      user.company,
      sourceCampaignId,
      targetCampaign,
    );
  }

  @Post('updateProfilePhoto')
  @UseInterceptors(FileInterceptor('photo')) // Sin validaciones
  async updateProfilePhoto(
    @UploadedFile() file: Express.Multer.File,
    @Query('id') id: string,
  ) {
    return this.leadersService.updateProfilePhoto(id, file);
  }

  @Get()
  findAll() {
    return this.leadersService.findAll();
  }

  @Get('findByGeo')
  findByGeo(
    @Req() req: any,
    @Query('department') department: string,
    @Query('city') city: string,
    @Query('campaign') campaign: string,
  ) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    return this.leadersService.findByGeo(
      department,
      city,
      campaign,
      user.company,
    );
  }

  @Get('findByEmail')
  @Roles(ROLES.ADM, ROLES.USR, ROLES.LDE)
  findByEmail(@Req() req: any) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    return this.leadersService.findByEmail(user.email);
  }

  @Get('findAllLeaders')
  findAllLeaders(
    @Req() req: any,
    @Query('idCampaign') idCampaign: string,
    @Query('query') query: string,
  ) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    return this.leadersService.findAllLeaders(idCampaign, query);
  }

  @Get('findByAutocomplete')
  findByAutocomplete(@Req() req: any, @Query('name') name: string) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }
    return this.leadersService.findByAutocomplete(name, user.company);
  }

  @Get('findById/:id')
  findOne(@Param('id') id: string) {
    return this.leadersService.findOne(id);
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

    if (!user.isActived) {
      throw new UnauthorizedException(
        'User is not active, please talk to the administrator',
      );
    }

    if (!user.isAdmin) {
      throw new UnauthorizedException(
        'User is not admin, please talk to the administrator',
      );
    }

    // Convierte from y limite a número, o usa valores por defecto
    const fromNumber = from !== undefined ? Number(from) : 0;
    const limiteNumber = limite !== undefined ? Number(limite) : 10;
    return this.leadersService.findByPage(
      fromNumber,
      limiteNumber,
      global,
      filters,
      user.company,
    );
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() updateLeaderDto: UpdateLeaderDto) {
    return this.leadersService.update(id, updateLeaderDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.leadersService.remove(id);
  }
}
