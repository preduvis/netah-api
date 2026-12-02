import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { CurrentUser } from 'src/auth/decorators/current-user-decorator';
import { ResponseMessage } from 'src/response/response.decorator';
import { User } from 'src/users/entities/user.entity';
import { ClientDisputesService } from './client-disputes.service';
import {
  AddEvidenceDto,
  AppealDto,
  ClientSendMessageDto,
  CreateDisputeDto,
  ListMyDisputesQueryDto,
  RespondDisputeDto,
} from './dto/client-dispute.dto';

@UseGuards(JwtAuthGuard)
@Controller()
export class DisputesController {
  constructor(private readonly disputes: ClientDisputesService) {}

  @ResponseMessage('Eligibility checked!')
  @Get('tasks/:taskId/dispute-eligibility')
  eligibility(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @CurrentUser() user: User,
  ) {
    return this.disputes.checkEligibility(taskId, user);
  }

  @ResponseMessage('Dispute created successfully!')
  @Post('disputes')
  create(@Body() dto: CreateDisputeDto, @CurrentUser() user: User) {
    return this.disputes.create(dto, user);
  }

  @ResponseMessage('Disputes retrieved successfully!')
  @Get('disputes')
  list(@Query() q: ListMyDisputesQueryDto, @CurrentUser() user: User) {
    return this.disputes.list(user, q);
  }

  @ResponseMessage('Dispute retrieved successfully!')
  @Get('disputes/:id')
  get(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: User) {
    return this.disputes.get(id, user);
  }

  @ResponseMessage('Response submitted. Our team will review both sides.')
  @Post('disputes/:id/response')
  respond(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RespondDisputeDto,
    @CurrentUser() user: User,
  ) {
    return this.disputes.respond(id, dto, user);
  }

  /**
   * Multipart upload straight through the API (field `file`). The repo has no
   * presigned-URL object store; evidence goes to private Cloudinary storage.
   */
  @ResponseMessage('Evidence added!')
  @Post('disputes/:id/evidence')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024, files: 1 },
    }),
  )
  addEvidence(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddEvidenceDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: User,
  ) {
    return this.disputes.addEvidence(id, dto, file, user);
  }

  @ResponseMessage('Messages retrieved successfully!')
  @Get('disputes/:id/messages')
  messages(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: User) {
    return this.disputes.messages(id, user);
  }

  @ResponseMessage('Message sent!')
  @Post('disputes/:id/messages')
  sendMessage(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ClientSendMessageDto,
    @CurrentUser() user: User,
  ) {
    return this.disputes.sendMessage(id, dto, user);
  }

  @ResponseMessage('Review requested!')
  @Post('disputes/:id/appeal')
  appeal(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AppealDto,
    @CurrentUser() user: User,
  ) {
    return this.disputes.appeal(id, dto, user);
  }
}
