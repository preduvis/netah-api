import { Module } from '@nestjs/common';
import { DisputesModule } from 'src/disputes/disputes.module';
import { OverviewController } from './overview.controller';
import { OverviewService } from './overview.service';

@Module({
  imports: [DisputesModule],
  controllers: [OverviewController],
  providers: [OverviewService],
})
export class OverviewModule {}
