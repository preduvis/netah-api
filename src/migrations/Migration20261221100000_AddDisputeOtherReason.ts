import { Migration } from '@mikro-orm/migrations';

export class Migration20261221100000_AddDisputeOtherReason extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table "dispute" drop constraint if exists "dispute_reason_check";`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_reason_check" check("reason" in ('NOT_DELIVERED', 'POOR_QUALITY', 'OVERCHARGED', 'NO_SHOW', 'DAMAGE', 'PAYMENT_NOT_RELEASED', 'OTHER'));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table "dispute" drop constraint if exists "dispute_reason_check";`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_reason_check" check("reason" in ('NOT_DELIVERED', 'POOR_QUALITY', 'OVERCHARGED', 'NO_SHOW', 'DAMAGE', 'PAYMENT_NOT_RELEASED'));`,
    );
  }
}
