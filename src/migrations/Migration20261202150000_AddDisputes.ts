import { Migration } from '@mikro-orm/migrations';

export class Migration20261202150000_AddDisputes extends Migration {
  override async up(): Promise<void> {
    // Escrow can now be frozen by an open dispute.
    this.addSql(
      `alter table "payments" drop constraint if exists "payments_status_check";`,
    );
    this.addSql(
      `alter table "payments" add constraint "payments_status_check" check("status" in ('PENDING', 'COMPLETED', 'ESCROWED', 'ON_HOLD', 'RELEASED', 'REFUNDED', 'FAILED'));`,
    );

    // Per-admin permission override (null = default set).
    this.addSql(`alter table "admin" add column "permissions" jsonb null;`);

    this.addSql(
      `create table "dispute" ("id" serial primary key, "task_id" int not null, "payment_id" int not null, "raised_by_role" text check ("raised_by_role" in ('POSTER', 'RUNNER')) not null, "raised_by_user_id" int not null, "poster_id" int not null, "runner_id" int not null, "reason" text check ("reason" in ('NOT_DELIVERED', 'POOR_QUALITY', 'OVERCHARGED', 'NO_SHOW', 'DAMAGE', 'PAYMENT_NOT_RELEASED')) not null, "status" text check ("status" in ('NEW', 'IN_REVIEW', 'AWAITING_POSTER', 'AWAITING_RUNNER', 'ESCALATED', 'RESOLVED')) not null default 'NEW', "severity" text check ("severity" in ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')) not null, "escrow_amount" decimal(12,2) not null, "currency" varchar(3) not null default 'NGN', "assignee_id" int null, "sla_due_at" timestamptz not null, "sla_remaining_seconds" int null, "awaiting_due_at" timestamptz null, "awaiting_since" timestamptz null, "opened_at" timestamptz not null, "resolved_at" timestamptz null, "reopen_count" int not null default 0, "sla_breached_at" timestamptz null, "sla_at_risk_notified_at" timestamptz null, "last_reminder_at" timestamptz null, "reminded50at" timestamptz null, "reminded90at" timestamptz null, "appeal_requested_at" timestamptz null, "appeal_reason" text null, "appeal_requested_by_id" int null, "created_at" timestamptz not null, "updated_at" timestamptz not null);`,
    );
    this.addSql(
      `create table "dispute_statement" ("id" serial primary key, "dispute_id" int not null, "party_role" text check ("party_role" in ('POSTER', 'RUNNER')) not null, "statement" text not null, "requested_outcome" text check ("requested_outcome" in ('FULL_REFUND', 'PARTIAL_REFUND', 'RELEASE_PAYMENT', 'OTHER')) not null, "requested_amount" decimal(12,2) null, "accepts_claim" boolean not null default false, "submitted_at" timestamptz not null);`,
    );
    this.addSql(
      `create table "dispute_resolution" ("id" serial primary key, "dispute_id" int not null, "version" int not null, "idempotency_key" varchar(255) null, "outcome" text check ("outcome" in ('REFUND_POSTER', 'RELEASE_RUNNER', 'SPLIT')) not null, "poster_amount" decimal(12,2) not null, "runner_amount" decimal(12,2) not null, "rationale" text not null, "notified" boolean not null default false, "follow_ups" jsonb null, "decided_by_id" int not null, "ledger_tx_ids" jsonb null, "decided_at" timestamptz not null, "superseded_at" timestamptz null);`,
    );
    this.addSql(
      `create table "dispute_note" ("id" serial primary key, "dispute_id" int not null, "admin_id" int null, "body" text not null, "created_at" timestamptz not null);`,
    );
    this.addSql(
      `create table "dispute_message" ("id" serial primary key, "dispute_id" int not null, "sender_type" text check ("sender_type" in ('POSTER', 'RUNNER', 'ADMIN')) not null, "sender_user_id" int null, "sender_admin_id" int null, "audience" text check ("audience" in ('POSTER', 'RUNNER', 'BOTH')) null, "body" text not null, "is_read" boolean not null default false, "created_at" timestamptz not null);`,
    );
    this.addSql(
      `create table "dispute_evidence" ("id" serial primary key, "dispute_id" int not null, "party_role" text check ("party_role" in ('POSTER', 'RUNNER')) not null, "kind" text check ("kind" in ('PHOTO', 'CHAT', 'RECEIPT', 'STATEMENT', 'LOCATION')) not null, "title" varchar(120) not null, "note" varchar(500) null, "file_key" varchar(255) null, "mime_type" varchar(255) null, "size_bytes" int null, "metadata" jsonb null, "admin_assessment" text check ("admin_assessment" in ('SUPPORTS_POSTER', 'SUPPORTS_RUNNER', 'NEUTRAL')) null, "assessed_by_id" int null, "assessed_at" timestamptz null, "created_at" timestamptz not null);`,
    );
    this.addSql(
      `create table "dispute_event" ("id" serial primary key, "dispute_id" int not null, "actor_type" text check ("actor_type" in ('POSTER', 'RUNNER', 'ADMIN', 'SYSTEM')) not null, "actor_id" varchar(255) null, "actor_name" varchar(255) null, "kind" text check ("kind" in ('OPENED', 'ASSIGNED', 'REQUESTED', 'RESPONDED', 'ESCALATED', 'EVIDENCE', 'NOTE', 'RESOLVED', 'REOPENED', 'SLA_BREACHED', 'SLA_AT_RISK', 'APPEAL_REQUESTED', 'REMINDER', 'FOLLOW_UP', 'AUTO_RESPONSE_TIMEOUT')) not null, "text" text not null, "payload" jsonb null, "client_visible" boolean not null default false, "created_at" timestamptz not null);`,
    );
    this.addSql(
      `create index "dispute_assignee_id_status_index" on "dispute" ("assignee_id", "status");`,
    );
    this.addSql(
      `create index "dispute_status_severity_sla_due_at_index" on "dispute" ("status", "severity", "sla_due_at");`,
    );
    this.addSql(
      `alter table "dispute_statement" add constraint "dispute_statement_dispute_id_party_role_unique" unique ("dispute_id", "party_role");`,
    );
    this.addSql(
      `alter table "dispute_resolution" add constraint "dispute_resolution_dispute_id_version_unique" unique ("dispute_id", "version");`,
    );
    this.addSql(
      `create index "dispute_event_dispute_id_created_at_index" on "dispute_event" ("dispute_id", "created_at");`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_task_id_foreign" foreign key ("task_id") references "task" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_payment_id_foreign" foreign key ("payment_id") references "payments" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_raised_by_user_id_foreign" foreign key ("raised_by_user_id") references "user" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_poster_id_foreign" foreign key ("poster_id") references "user" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_runner_id_foreign" foreign key ("runner_id") references "user" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_assignee_id_foreign" foreign key ("assignee_id") references "admin" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute" add constraint "dispute_appeal_requested_by_id_foreign" foreign key ("appeal_requested_by_id") references "user" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute_statement" add constraint "dispute_statement_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_resolution" add constraint "dispute_resolution_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_resolution" add constraint "dispute_resolution_decided_by_id_foreign" foreign key ("decided_by_id") references "admin" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_note" add constraint "dispute_note_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_note" add constraint "dispute_note_admin_id_foreign" foreign key ("admin_id") references "admin" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute_message" add constraint "dispute_message_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_message" add constraint "dispute_message_sender_user_id_foreign" foreign key ("sender_user_id") references "user" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute_message" add constraint "dispute_message_sender_admin_id_foreign" foreign key ("sender_admin_id") references "admin" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute_evidence" add constraint "dispute_evidence_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );
    this.addSql(
      `alter table "dispute_evidence" add constraint "dispute_evidence_assessed_by_id_foreign" foreign key ("assessed_by_id") references "admin" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "dispute_event" add constraint "dispute_event_dispute_id_foreign" foreign key ("dispute_id") references "dispute" ("id") on update cascade;`,
    );

    // At most one ACTIVE dispute per task (partial unique index, spec 3.1).
    this.addSql(
      `create unique index "dispute_one_active_per_task" on "dispute" ("task_id") where "status" <> 'RESOLVED';`,
    );
    // An escrow payment can only be frozen by one active dispute at a time.
    this.addSql(
      `create unique index "dispute_one_active_per_payment" on "dispute" ("payment_id") where "status" <> 'RESOLVED';`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "dispute_event" cascade;`);
    this.addSql(`drop table if exists "dispute_evidence" cascade;`);
    this.addSql(`drop table if exists "dispute_message" cascade;`);
    this.addSql(`drop table if exists "dispute_note" cascade;`);
    this.addSql(`drop table if exists "dispute_resolution" cascade;`);
    this.addSql(`drop table if exists "dispute_statement" cascade;`);
    this.addSql(`drop table if exists "dispute" cascade;`);

    // Frozen escrow goes back to COMPLETED (what verifyPayment sets) before the new status is removed.
    this.addSql(
      `update "payments" set "status" = 'COMPLETED' where "status" = 'ON_HOLD';`,
    );
    this.addSql(
      `alter table "payments" drop constraint if exists "payments_status_check";`,
    );
    this.addSql(
      `alter table "payments" add constraint "payments_status_check" check("status" in ('PENDING', 'COMPLETED', 'ESCROWED', 'RELEASED', 'REFUNDED', 'FAILED'));`,
    );
    this.addSql(`alter table "admin" drop column "permissions";`);
  }
}
