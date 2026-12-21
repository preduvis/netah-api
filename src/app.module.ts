import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard } from './common/app-throttler.guard';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { UsersModule } from './users/users.module';
import { AdminsModule } from './admins/admins.module';
import { AuthModule } from './auth/auth.module';
import { TasksModule } from './tasks/tasks.module';
import { CategoriesModule } from './tasks/categories.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ProfileModule } from './profile/profile.module';
import { EmailModule } from './email/email.module';
import { SupportModule } from './support/support.module';
import { DisputesModule } from './disputes/disputes.module';
import { OverviewModule } from './overview/overview.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    // Global default: 120 requests/min per IP. Sensitive routes tighten this
    // with @Throttle; webhooks opt out with @SkipThrottle.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    MikroOrmModule.forRoot(),
    UsersModule,
    AdminsModule,
    AuthModule,
    TasksModule,
    CategoriesModule,
    NotificationsModule,
    ProfileModule,
    EmailModule,
    SupportModule,
    DisputesModule,
    OverviewModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
