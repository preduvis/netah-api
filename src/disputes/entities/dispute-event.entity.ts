import {
  Opt,
  Entity,
  Enum,
  Index,
  ManyToOne,
  PrimaryKey,
  Property,
} from '@mikro-orm/core';
import { Dispute } from './dispute.entity';
import { DisputeEventActor, DisputeEventKind } from '../dispute.enums';

/** Append-only timeline + audit trail. */
@Entity()
@Index({ properties: ['dispute', 'createdAt'] })
export class DisputeEvent {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @Enum(() => DisputeEventActor)
  actorType!: DisputeEventActor;

  @Property({ nullable: true })
  actorId?: string;

  @Property({ nullable: true })
  actorName?: string;

  @Enum(() => DisputeEventKind)
  kind!: DisputeEventKind;

  @Property({ type: 'text' })
  text!: string;

  @Property({ type: 'json', nullable: true })
  payload?: Record<string, any>;

  /** Client apps only receive events with this set. */
  @Property({ default: false })
  clientVisible: boolean & Opt = false;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  createdAt?: Date;
}
