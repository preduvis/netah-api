import { Throttle } from '@nestjs/throttler';
import {
  Controller,
  Post,
  Body,
  Res,
  Req,
  UseGuards,
  Put,
  Get,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AdminLoginDto } from './dto/admin-login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { Verify2FADto } from './dto/verify-2fa.dto';
import { Verify2FALoginDto } from './dto/verify-2fa-login.dto';
import { ResponseMessage } from 'src/response/response.decorator';
import { Response, Request } from 'express';
import { AdminJwtAuthGuard } from './guards/admin-jwt-auth.guard';
import { Must2FAGuard } from './guards/must-2fa.guard';
import { CurrentUser } from './decorators/current-user-decorator';
import { CurrentAdmin } from './decorators/current-admin.decorator';
import { Admin } from 'src/admins/entities/admin.entity';
import { AdminsService } from 'src/admins/admins.service';

@Controller('admin/auth')
export class AdminController {
  constructor(
    private readonly authService: AuthService,
    private readonly adminsService: AdminsService,
  ) {}

  @ResponseMessage('Admin login successful!')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  adminLogin(
    @Body() adminLoginDto: AdminLoginDto,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    return this.authService.adminLogin2FA(adminLoginDto, res, req);
  }

  @ResponseMessage('2FA verification successful!')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('2fa/verify-login')
  verify2FALogin(
    @Body() verify2FALoginDto: Verify2FALoginDto,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    return this.authService.verify2FALogin(
      verify2FALoginDto.pendingToken,
      verify2FALoginDto.code,
      res,
      req,
    );
  }

  @ResponseMessage('Current admin retrieved successfully!')
  @UseGuards(AdminJwtAuthGuard)
  @Get('me')
  getMe(@CurrentAdmin() admin: Admin) {
    return this.adminsService.getMe(admin);
  }

  @ResponseMessage('Password changed successfully!')
  @UseGuards(AdminJwtAuthGuard)
  @Put('change-password')
  changePassword(
    @CurrentUser() admin: Admin,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    return this.authService.changeAdminPassword(admin, changePasswordDto);
  }

  @ResponseMessage(
    '2FA secret generated successfully! Scan QR code with authenticator app.',
  )
  @UseGuards(AdminJwtAuthGuard)
  @Post('2fa/generate')
  generate2FA(@CurrentUser() admin: Admin) {
    return this.authService.generate2FASecret(admin);
  }

  @ResponseMessage(
    '2FA enabled successfully! You will need to enter code on next login.',
  )
  @UseGuards(AdminJwtAuthGuard)
  @Post('2fa/enable')
  enable2FA(@CurrentUser() admin: Admin, @Body() verify2FADto: Verify2FADto) {
    return this.authService.enable2FA(admin, verify2FADto);
  }

  @ResponseMessage('2FA disabled successfully!')
  @UseGuards(AdminJwtAuthGuard, Must2FAGuard)
  @Post('2fa/disable')
  disable2FA(@CurrentUser() admin: Admin, @Body() verify2FADto: Verify2FADto) {
    return this.authService.disable2FA(admin, verify2FADto);
  }
}
