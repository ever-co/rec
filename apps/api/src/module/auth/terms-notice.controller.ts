import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { TermsNotice, TermsNoticeService } from '../terms/terms-notice.service';
import { getClientIp } from './client-ip';
import { User } from './decorators/user.decorator';
import { TermsNoticeDto } from './dto/auth.dto';
import { AuthGuard, IRequestUser } from './guards/auth.guard';

/**
 * The notice about new Terms of Service, for the signed-in person. Nobody can ask or answer for somebody else:
 * the person is the credential's, and the body names only a version.
 */
@Controller('terms/notice')
@UseGuards(AuthGuard)
export class TermsNoticeController {
  constructor(private readonly termsNoticeService: TermsNoticeService) {}

  /** `notice` is null when there is nothing to show, which is always so on an installation without the settings. */
  @Get()
  async pending(
    @User() user: IRequestUser,
  ): Promise<{ notice: TermsNotice | null }> {
    const notice = await this.termsNoticeService.pending(user.id);
    return { notice };
  }

  @Post('shown')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  shown(
    @User() user: IRequestUser,
    @Body() { version }: TermsNoticeDto,
  ): Promise<TermsNotice> {
    return this.termsNoticeService.markShown(user.id, version);
  }

  @Post('later')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  later(
    @User() user: IRequestUser,
    @Body() { version }: TermsNoticeDto,
  ): Promise<{ hiddenUntil: string }> {
    return this.termsNoticeService.hide(user.id, version);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  accept(
    @User() user: IRequestUser,
    @Body() { version }: TermsNoticeDto,
    @Req() request: Request,
  ): Promise<{ acceptedAt: string }> {
    return this.termsNoticeService.accept(user.id, version, {
      ip: getClientIp(request),
      userAgent: request?.headers?.['user-agent'] ?? null,
    });
  }
}
