import {
  Opt,
  Entity,
  Enum,
  Index,
  ManyToOne,
  PrimaryKey,
  Property,
} from '@mikro-orm/core';
import { Task } from 'src/tasks/entities/task.entity';
import { Payment } from 'src/tasks/entities/payment.entity';
import { User } from 'src/users/entities/user.entity';
import { Admin } from 'src/admins/entities/admin.entity';
import {
  DisputeReason,
  DisputeRole,
  DisputeSeverity,
  DisputeStatus,
} from '../dispute.enums';

@Entity()
@Index({ properties: ['status', 'severity', 'slaDueAt'] })
@Index({ properties: ['assignee', 'status'] })
export class Dispute {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Task)
  task!: Task;

  /** The escrow payment frozen by this dispute. */
  @ManyToOne(() => Payment)
  payment!: Payment;

  @Enum(() => DisputeRole)
  raisedByRole!: DisputeRole;

  @ManyToOne(() => User)
  raisedByUser!: User;

  @ManyToOne(() => User)
  poster!: User;

  @ManyToOne(() => User)
  runner!: User;

  @Enum(() => DisputeReason)
  reason!: DisputeReason;

  @Enum(() => DisputeStatus)
  status: DisputeStatus & Opt = DisputeStatus.NEW;

  @Enum(() => DisputeSeverity)
  severity!: DisputeSeverity;

  @Property({ columnType: 'decimal(12,2)' })
  escrowAmount!: number;

  @Property({ length: 3, default: 'NGN' })
  currency: string & Opt = 'NGN';

  @ManyToOne(() => Admin, { nullable: true })
  assignee?: Admin;

  @Property({ type: 'timestamptz' })
  slaDueAt!: Date;

  /** Seconds left on the SLA clock while it is paused in AWAITING_*. */
  @Property({ nullable: true })
  slaRemainingSeconds?: number;

  @Property({ type: 'timestamptz', nullable: true })
  awaitingDueAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  awaitingSince?: Date;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  openedAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  resolvedAt?: Date;

  @Property({ default: 0 })
  reopenCount: number & Opt = 0;

  // --- job bookkeeping (each fires once per case / awaiting window) ---
  @Property({ type: 'timestamptz', nullable: true })
  slaBreachedAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  slaAtRiskNotifiedAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  lastReminderAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  reminded50At?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  reminded90At?: Date;

  // --- appeal ---
  @Property({ type: 'timestamptz', nullable: true })
  appealRequestedAt?: Date;

  @Property({ type: 'text', nullable: true })
  appealReason?: string;

  @ManyToOne(() => User, { nullable: true })
  appealRequestedBy?: User;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  createdAt?: Date;

  @Property({
    type: 'timestamptz',
    onCreate: () => new Date(),
    onUpdate: () => new Date(),
  })
  updatedAt?: Date;

  get reference(): string & Opt {
    return `DSP-${this.id}`;
  }
}
