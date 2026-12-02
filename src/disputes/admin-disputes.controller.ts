import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AdminJwtAuthGuard } from 'src/auth/guards/admin-jwt-auth.guard';
import { MustChangePasswordGuard } from 'src/auth/guards/must-change-password.guard';
import { Must2FAGuard } from 'src/auth/guards/must-2fa.guard';
import { CurrentAdmin } from 'src/auth/decorators/current-admin.decorator';
import { Admin } from 'src/admins/entities/admin.entity';
import { ResponseMessage } from 'src/response/response.decorator';
import { DisputesService } from './disputes.service';
import { PermissionsGuard } from './permissions.guard';
import { RequirePermission } from './permissions.decorator';
import { DisputePermission as P } from './dispute.enums';
import {
  AddNoteDto,
  AdminSendMessageDto,
  AssessEvidenceDto,
  AssignDisputeDto,
  EscalateDisputeDto,
  ListDisputesQueryDto,
  ReopenDisputeDto,
  RequestInfoDto,
  ResolveDisputeDto,
  SetSeverityDto,
} from './dto/admin-dispute.dto';

@UseGuards(
  AdminJwtAuthGuard,
  MustChangePasswordGuard,
  Must2FAGuard,
  PermissionsGuard,
)
@Controller('admin/disputes')
export class AdminDisputesController {
  constructor(private readonly disputes: DisputesService) {}

  // NB: static routes (summary, export) must precede ':id'.

  @ResponseMessage('Disputes retrieved successfully!')
  @RequirePermission(P.READ)
  @Get()
  list(@Query() q: ListDisputesQueryDto, @CurrentAdmin() admin: Admin) {
    return this.disputes.list(q, admin);
  }

  @ResponseMessage('Dispute summary retrieved successfully!')
  @RequirePermission(P.READ)
  @Get('summary')
  summary(@CurrentAdmin() admin: Admin) {
    return this.disputes.summary(admin);
  }

  @RequirePermission(P.READ)
  @Get('export')
  async export(
    @Query() q: ListDisputesQueryDto,
    @CurrentAdmin() admin: Admin,
    @Res() res: Response,
  ) {
    const csv = await this.disputes.exportCsv(q, admin);
    res
      .status(200)
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="disputes.csv"',
      })
      .send(csv);
  }

  @ResponseMessage('Dispute retrieved successfully!')
  @RequirePermission(P.READ)
  @Get(':id')
  detail(
    @Param('id', ParseIntPipe) id: number,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.detail(id, admin, req.ip);
  }

  @ResponseMessage('Dispute assignment updated!')
  @RequirePermission(P.ASSIGN)
  @Post(':id/actions/assign')
  @HttpCode(HttpStatus.OK)
  assign(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AssignDisputeDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.assign(id, dto.adminId ?? null, admin, req.ip);
  }

  @ResponseMessage('Case assigned to you!')
  @RequirePermission(P.ASSIGN)
  @Post(':id/actions/take')
  @HttpCode(HttpStatus.OK)
  take(
    @Param('id', ParseIntPipe) id: number,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.take(id, admin, req.ip);
  }

  @ResponseMessage('Severity raised!')
  @RequirePermission(P.REVIEW)
  @Post(':id/actions/set-severity')
  @HttpCode(HttpStatus.OK)
  setSeverity(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SetSeverityDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.raiseSeverity(id, dto, admin, req.ip);
  }

  @ResponseMessage('Information requested!')
  @RequirePermission(P.REVIEW)
  @Post(':id/actions/request-info')
  @HttpCode(HttpStatus.OK)
  requestInfo(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequestInfoDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.requestInfo(id, dto, admin, req.ip);
  }

  @ResponseMessage('Marked as responded!')
  @RequirePermission(P.REVIEW)
  @Post(':id/actions/mark-responded')
  @HttpCode(HttpStatus.OK)
  markResponded(
    @Param('id', ParseIntPipe) id: number,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.markResponded(id, admin, req.ip);
  }

  @ResponseMessage('Reminder sent!')
  @RequirePermission(P.REVIEW)
  @Post(':id/actions/remind')
  @HttpCode(HttpStatus.OK)
  remind(
    @Param('id', ParseIntPipe) id: number,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.remind(id, admin, req.ip);
  }

  @ResponseMessage('Dispute escalated!')
  @RequirePermission(P.REVIEW)
  @Post(':id/actions/escalate')
  @HttpCode(HttpStatus.OK)
  escalate(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EscalateDisputeDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.escalate(id, dto, admin, req.ip);
  }

  @ResponseMessage('Dispute resolved!')
  @RequirePermission(P.RESOLVE)
  @Post(':id/actions/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResolveDisputeDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.resolve(id, dto, admin, idempotencyKey, req.ip);
  }

  @ResponseMessage('Dispute reopened!')
  @RequirePermission(P.REOPEN)
  @Post(':id/actions/reopen')
  @HttpCode(HttpStatus.OK)
  reopen(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReopenDisputeDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.reopen(id, dto, admin, req.ip);
  }

  @ResponseMessage('Message sent!')
  @RequirePermission(P.REVIEW)
  @Post(':id/messages')
  @HttpCode(HttpStatus.CREATED)
  message(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AdminSendMessageDto,
    @CurrentAdmin() admin: Admin,
  ) {
    return this.disputes.sendMessage(id, dto, admin);
  }

  @ResponseMessage('Note added!')
  @RequirePermission(P.REVIEW)
  @Post(':id/notes')
  @HttpCode(HttpStatus.CREATED)
  note(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddNoteDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.addNote(id, dto, admin, req.ip);
  }

  @ResponseMessage('Evidence assessment updated!')
  @RequirePermission(P.REVIEW)
  @Patch(':id/evidence/:evidenceId')
  assess(
    @Param('id', ParseIntPipe) id: number,
    @Param('evidenceId', ParseIntPipe) evidenceId: number,
    @Body() dto: AssessEvidenceDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.disputes.assessEvidence(id, evidenceId, dto, admin, req.ip);
  }
}
