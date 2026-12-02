import {
  Opt,
  Entity,
  Enum,
  ManyToOne,
  PrimaryKey,
  Property,
  Unique,
} from '@mikro-orm/core';
import { Dispute } from './dispute.entity';
import { Admin } from 'src/admins/entities/admin.entity';
import { ResolutionOutcome } from '../dispute.enums';

/**
 * One row per decision. Reopening archives the row (supersededAt) instead of
 * deleting it; the next decision gets version + 1.
 */
@Entity()
@Unique({ properties: ['dispute', 'version'] })
export class DisputeResolution {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @Property()
  version!: number;

  /** Client-supplied; same key on retry returns the stored result. */
  @Property({ nullable: true })
  idempotencyKey?: string;

  @Enum(() => ResolutionOutcome)
  outcome!: ResolutionOutcome;

  @Property({ columnType: 'decimal(12,2)' })
  posterAmount!: number;

  @Property({ columnType: 'decimal(12,2)' })
  runnerAmount!: number;

  @Property({ type: 'text' })
  rationale!: string;

  @Property({ default: false })
  notified: boolean & Opt = false;

  @Property({ type: 'json', nullable: true })
  followUps?: string[];

  @ManyToOne(() => Admin)
  decidedBy!: Admin;

  @Property({ type: 'json', nullable: true })
  ledgerTxIds?: Record<string, any>[];

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  decidedAt?: Date;

  @Property({ type: 'timestamptz', nullable: true })
  supersededAt?: Date;
}
