import { Controller, Get, Param } from '@nestjs/common';
import { QrAccessService } from './qr-access.service.js';

@Controller('qr')
export class QrController {
  constructor(private readonly qrAccessService: QrAccessService) {}

  @Get(':token')
  getPublicContext(@Param('token') token: string) {
    return this.qrAccessService.getPublicContext(token);
  }
}
