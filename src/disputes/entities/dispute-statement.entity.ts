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
import { DisputeRole, RequestedOutcome } from '../dispute.enums';

@Entity()
@Unique({ properties: ['dispute', 'partyRole'] })
export class DisputeStatement {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @Enum(() => DisputeRole)
  partyRole!: DisputeRole;

  @Property({ type: 'text' })
  statement!: string;

  @Enum(() => RequestedOutcome)
  requestedOutcome!: RequestedOutcome;

  @Property({ columnType: 'decimal(12,2)', nullable: true })
  requestedAmount?: number;

  /** Respondent agrees with the claim up front (reviewed, never auto-resolves). */
  @Property({ default: false })
  acceptsClaim: boolean & Opt = false;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  submittedAt?: Date;
}
