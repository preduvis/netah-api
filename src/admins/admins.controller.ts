import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Res,
  Query,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { AdminsService } from './admins.service';
import { CreateAdminDto } from './dto/create-admin.dto';
import { ResponseMessage } from 'src/response/response.decorator';
import { AdminJwtAuthGuard } from 'src/auth/guards/admin-jwt-auth.guard';
import { MustChangePasswordGuard } from 'src/auth/guards/must-change-password.guard';
import { Must2FAGuard } from 'src/auth/guards/must-2fa.guard';
import { SuperAdminGuard } from 'src/auth/guards/super-admin.guard';
import { Response } from 'express';
import { EmailService } from 'src/email/email.service';
import { EntityManager } from '@mikro-orm/postgresql';
import { CurrentUser } from 'src/auth/decorators/current-user-decorator';
import { Admin } from './entities/admin.entity';
import { effectivePermissions } from 'src/disputes/admin-permissions';

@UseGuards(AdminJwtAuthGuard, MustChangePasswordGuard, Must2FAGuard)
@Controller('admin/admins')
export class AdminsController {
  constructor(
    private readonly adminsService: AdminsService,
    private readonly emailService: EmailService,
    private readonly em: EntityManager,
  ) {}

  @ResponseMessage('Admin created successfully!')
  @Post()
  async create(
    @Body() createAdminDto: CreateAdminDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Prevent creation of admins with reserved name
    if (
      createAdminDto.firstName === 'App' &&
      createAdminDto.lastName === 'Administrator'
    ) {
      throw new ConflictException(
        'Cannot create admin with name "App Administrator". Please use a different name.',
      );
    }

    const existingEmail = await this.adminsService.findOneByEmailWithPassword(
      createAdminDto.email,
    );
    const existingPhone = await this.adminsService.findOneByPhoneNumber(
      createAdminDto.phoneNumber,
    );

    if (existingEmail || existingPhone) {
      throw new ConflictException(
        'Admin already exists. Please use a different email or phone number!',
      );
    }

    // Use transaction to ensure atomicity: only create admin if email sends successfully
    return await this.em.transactional(async (em) => {
      const admin = await this.adminsService.createWithoutFlush(createAdminDto);

      // Send welcome email with credentials
      const emailResult = await this.emailService.sendAdminCreatedEmail(
        admin.email,
        admin.firstName,
        admin.lastName,
        createAdminDto.password,
      );

      if (!emailResult.success) {
        throw new InternalServerErrorException(
          'Failed to send admin welcome email. Admin creation aborted.',
        );
      }

      // If email succeeds, flush to commit the admin
      await em.flush();

      return {
        id: admin.id,
        email: admin.email,
        firstName: admin.firstName,
        lastName: admin.lastName,
        phoneNumber: admin.phoneNumber,
        mustChangePassword: admin.mustChangePassword,
      };
    });
  }

  @ResponseMessage('Current admin retrieved successfully!')
  @Get('me')
  getMe(@CurrentUser() admin: Admin) {
    return {
      id: admin.id,
      email: admin.email,
      firstName: admin.firstName,
      lastName: admin.lastName,
      phoneNumber: admin.phoneNumber,
      twoFactorEnabled: admin.twoFactorEnabled,
      mustChangePassword: admin.mustChangePassword,
      createdAt: admin.createdAt,
      updatedAt: admin.updatedAt,
      permissions: effectivePermissions(admin),
    };
  }

  @ResponseMessage('All admins retrieved successfully!')
  @Get()
  findAll() {
    return this.adminsService.findAll();
  }

  @ResponseMessage('Admin retrieved successfully!')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.adminsService.findOne(+id);
  }

  @ResponseMessage('Admin updated successfully!')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateAdminDto: Partial<CreateAdminDto>,
  ) {
    return this.adminsService.update(+id, updateAdminDto);
  }

  @ResponseMessage('Admin deleted successfully!')
  @UseGuards(SuperAdminGuard)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.adminsService.remove(+id);
  }

  @ResponseMessage('Audit logs retrieved successfully!')
  @Get('audit-logs/all')
  getAuditLogs(
    @Query('adminId') adminId?: number,
    @Query('action') action?: string,
    @Query('taskId') taskId?: string,
    @Query('userId') userId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.adminsService.getAuditLogs({
      adminId,
      action,
      taskId,
      userId,
      fromDate,
      toDate,
      page,
      pageSize,
    });
  }
}
