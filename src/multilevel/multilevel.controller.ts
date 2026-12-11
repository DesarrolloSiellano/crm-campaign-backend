import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  Query,
  UnauthorizedException,
  Req,
  UseGuards,
  ParseArrayPipe,
} from '@nestjs/common';
import { MultilevelService } from './multilevel.service';
import { CreateMultilevelDto } from './dto/create-multilevel.dto';
import { UpdateMultilevelDto } from './dto/update-multilevel.dto';
import { JwtAuthGuard } from '../core/guards/jwt-auth.guard';
import { RolesGuard } from '../core/guards/roles.guard';
import { FeatureGuard } from '../core/guards/feature.guard';
import { RequireFeature } from '../core/decorators/require-feature.decorator';

@Controller('multilevel')
export class MultilevelController {
  constructor(private readonly multilevelService: MultilevelService) {}

  @Post()
  create(@Body() createMultilevelDto: CreateMultilevelDto) {
    return this.multilevelService.create(createMultilevelDto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard, FeatureGuard)
  @RequireFeature('features.georreferenciacion')
  @Get('findByGeo')
  findByGeo(
    @Req() req: any,
    @Query('department') department: string,
    @Query('city') city: string,
    @Query('campaign') campaign: string,
    @Query('idParentLevel') idParentLevel: string,
  ) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    const scopedParentLevel =
      !user.isAdmin && !user.isSuperAdmin ? user._id : idParentLevel;

    return this.multilevelService.findByGeo(
      department,
      city,
      campaign,
      user.company,
      scopedParentLevel,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('/findByWhatsApps')
  findByWhatsapps(
    @Query('whatsapps', new ParseArrayPipe({ items: String, separator: ',' }))
    whatsapps: string[],
  ) {
    return this.multilevelService.findByWhatsapps(whatsapps);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('/findByEmails')
  findByEmails(
    @Query('emails', new ParseArrayPipe({ items: String, separator: ',' }))
    emails: string[],
  ) {
    return this.multilevelService.findByEmails(emails);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('/findByWhatsApp/:whatsapp')
  findByWhatsapp(@Param('whatsapp') whatsapp: string) {
    return this.multilevelService.findByWhatsapp(whatsapp);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('/findByEmail/:email')
  findByEmail(@Param('email') email: string) {
    return this.multilevelService.findByEmail(email);
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  findAll() {
    return this.multilevelService.findAll();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('findByPage')
  findByPage(
    @Req() req: any,
    @Query('from') from?: number,
    @Query('limite') limite?: number,
    @Query('global') global?: string,
    @Query('filters') filters?: string,
    @Query('idParentLevel') idParentLevel?: any,
  ) {
    const user = req.user;

    if (!user) {
      throw new UnauthorizedException('User not authorized');
    }

    const scopedParentLevel =
      !user.isAdmin && !user.isSuperAdmin ? user._id : idParentLevel;

    // Convierte from y limite a número, o usa valores por defecto
    const fromNumber = from !== undefined ? Number(from) : 0;
    const limiteNumber = limite !== undefined ? Number(limite) : 10;
    return this.multilevelService.findByPage(
      fromNumber,
      limiteNumber,
      global,
      filters,
      scopedParentLevel,
      user,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('findByIdParentLevel')
  findByIdParentLevel(@Query('idParentLevel') id: string, @Req() req: any) {
    const user = req.user;
    const scopedId = !user.isAdmin && !user.isSuperAdmin ? user._id : id;
    return this.multilevelService.findByIdParentLevel(scopedId);
  }

  // Público para el flujo de invitación por QR (solo devuelve el registro base).
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.multilevelService.findOne(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() updateMultilevelDto: UpdateMultilevelDto,
  ) {
    return this.multilevelService.update(id, updateMultilevelDto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.multilevelService.remove(id);
  }
}
