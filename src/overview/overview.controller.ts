import {
  BadRequestException,
  Controller,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import { AdminJwtAuthGuard } from 'src/auth/guards/admin-jwt-auth.guard';
import { MustChangePasswordGuard } from 'src/auth/guards/must-change-password.guard';
import { Must2FAGuard } from 'src/auth/guards/must-2fa.guard';
import { CurrentAdmin } from 'src/auth/decorators/current-admin.decorator';
import { Admin } from 'src/admins/entities/admin.entity';
import { ResponseMessage } from 'src/response/response.decorator';
import {
  OVERVIEW_SECTIONS,
  OverviewSection,
  OverviewService,
} from './overview.service';

@UseGuards(AdminJwtAuthGuard, MustChangePasswordGuard, Must2FAGuard)
@Controller('admin/overview')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @ResponseMessage('Overview retrieved successfully!')
  @Get()
  get(@CurrentAdmin() admin: Admin) {
    return this.overview.overview(admin);
  }

  /** Just one section: /admin/overview/disputes | tasks | payments | users */
  @ResponseMessage('Overview retrieved successfully!')
  @Get(':section')
  section(@Param('section') section: string, @CurrentAdmin() admin: Admin) {
    if (!(OVERVIEW_SECTIONS as readonly string[]).includes(section)) {
      throw new BadRequestException(
        `Unknown section. Use one of: ${OVERVIEW_SECTIONS.join(', ')}`,
      );
    }
    return this.overview.section(admin, section as OverviewSection);
  }
}
