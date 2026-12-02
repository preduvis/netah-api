import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Dispute } from './entities/dispute.entity';
import { DisputeStatement } from './entities/dispute-statement.entity';
import { DisputeEvidence } from './entities/dispute-evidence.entity';
import { DisputeMessage } from './entities/dispute-message.entity';
import { DisputeNote } from './entities/dispute-note.entity';
import { DisputeEvent } from './entities/dispute-event.entity';
import { DisputeResolution } from './entities/dispute-resolution.entity';
import { Payment } from 'src/tasks/entities/payment.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { TaskBid } from 'src/tasks/entities/task-bid.entity';
import { TaskActivity } from 'src/tasks/entities/task-activity.entity';
import { TaskFlag } from 'src/tasks/entities/task-flag.entity';
import { AdminAuditLog } from 'src/tasks/entities/admin-audit-log.entity';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { CloudinaryModule } from 'src/cloudinary/cloudinary.module';
import { DisputeRealtime } from './dispute-realtime';
import { DisputeSupportService } from './dispute-support.service';
import { DisputesService } from './disputes.service';
import { ClientDisputesService } from './client-disputes.service';
import { DisputesJobsService } from './disputes-jobs.service';
import { DisputesGateway } from './disputes.gateway';
import { AdminDisputesController } from './admin-disputes.controller';
import { DisputesController } from './disputes.controller';
import { PermissionsGuard } from './permissions.guard';

@Module({
  imports: [
    MikroOrmModule.forFeature([
      Dispute,
      DisputeStatement,
      DisputeEvidence,
      DisputeMessage,
      DisputeNote,
      DisputeEvent,
      DisputeResolution,
      Payment,
      Task,
      TaskBid,
      TaskActivity,
      TaskFlag,
      AdminAuditLog,
    ]),
    JwtModule.registerAsync({
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
      inject: [ConfigService],
    }),
    NotificationsModule,
    CloudinaryModule,
  ],
  controllers: [AdminDisputesController, DisputesController],
  providers: [
    DisputeRealtime,
    DisputeSupportService,
    DisputesService,
    ClientDisputesService,
    DisputesJobsService,
    DisputesGateway,
    PermissionsGuard,
  ],
  exports: [DisputesService],
})
export class DisputesModule {}
