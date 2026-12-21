import { Migration } from '@mikro-orm/migrations';

export class Migration20261211100000_AddPaymentUpdatedAt extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table "payments" add column "updated_at" timestamptz null;`,
    );
    // Backfill from the lifecycle timestamps (greatest() ignores nulls).
    this.addSql(
      `update "payments" set "updated_at" = greatest("created_at", "escrowed_at", "completed_at", "released_at", "refunded_at");`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "payments" drop column "updated_at";`);
  }
}
