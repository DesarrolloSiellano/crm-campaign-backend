import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { DigitalCardService } from './digital-card.service';
import { CreateDigitalCardDto } from './dto/create-digital-card.dto';
import { JwtAuthGuard } from '../core/guards/jwt-auth.guard';
import { RolesGuard } from '../core/guards/roles.guard';
import { FeatureGuard } from '../core/guards/feature.guard';
import { RequireFeature } from '../core/decorators/require-feature.decorator';

@Controller('digital-card')
export class DigitalCardController {
  constructor(private readonly digitalCardService: DigitalCardService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard, FeatureGuard)
  @RequireFeature('features.qr')
  upsert(@Body() createDigitalCardDto: CreateDigitalCardDto) {
    return this.digitalCardService.upsert(createDigitalCardDto);
  }

  // Público para el flujo de invitación por QR. El tenant es opcional porque
  // el enlace público no lleva JWT; el invitado lo obtiene del líder padre.
  @Get(':company')
  findByCompany(
    @Param('company') company: string,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.digitalCardService.findByCompany(company, tenantId);
  }
}
