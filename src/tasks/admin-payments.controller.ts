import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { ResponseMessage } from 'src/response/response.decorator';
import { AdminJwtAuthGuard } from 'src/auth/guards/admin-jwt-auth.guard';
import { MustChangePasswordGuard } from 'src/auth/guards/must-change-password.guard';
import { Must2FAGuard } from 'src/auth/guards/must-2fa.guard';
import { CurrentAdmin } from 'src/auth/decorators/current-admin.decorator';
import { Admin } from 'src/admins/entities/admin.entity';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { AdminPaymentsService } from './admin-payments.service';
import {
  ListPaymentsQueryDto,
  RefundEscrowDto,
  ReleaseEscrowDto,
} from './dto/admin-payment.dto';

@UseGuards(AdminJwtAuthGuard, MustChangePasswordGuard, Must2FAGuard)
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(
    private readonly payments: AdminPaymentsService,
    @InjectRepository(Payment)
    private readonly paymentRepo: EntityRepository<Payment>,
  ) {}

  /** Reference · Task · Parties · Amount · Updated · Status */
  @ResponseMessage('Payments retrieved successfully!')
  @Get()
  list(@Query() q: ListPaymentsQueryDto) {
    return this.payments.list(q);
  }

  // Static route: must stay above ':id'.
  @ResponseMessage('Payment statistics retrieved successfully!')
  @Get('stats/overview')
  async getPaymentStats() {
    const count = (status: PaymentStatus) => this.paymentRepo.count({ status });
    const [totalPayments, completedPayments, pendingPayments, failedPayments] =
      await Promise.all([
        this.paymentRepo.count(),
        count(PaymentStatus.COMPLETED),
        count(PaymentStatus.PENDING),
        count(PaymentStatus.FAILED),
      ]);
    return {
      totalPayments,
      completedPayments,
      pendingPayments,
      failedPayments,
    };
  }

  @ResponseMessage('Payment retrieved successfully!')
  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.payments.detail(id);
  }

  @ResponseMessage('Payment released successfully!')
  @Post(':id/actions/release')
  @HttpCode(HttpStatus.OK)
  release(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReleaseEscrowDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.payments.release(id, dto, admin, req.ip);
  }

  @ResponseMessage('Payment refunded successfully!')
  @Post(':id/actions/refund')
  @HttpCode(HttpStatus.OK)
  refund(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RefundEscrowDto,
    @CurrentAdmin() admin: Admin,
    @Req() req: Request,
  ) {
    return this.payments.refund(id, dto, admin, req.ip);
  }
}
