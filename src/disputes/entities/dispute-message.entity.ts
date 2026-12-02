import {
  Opt,
  Entity,
  Enum,
  ManyToOne,
  PrimaryKey,
  Property,
} from '@mikro-orm/core';
import { Dispute } from './dispute.entity';
import { User } from 'src/users/entities/user.entity';
import { Admin } from 'src/admins/entities/admin.entity';
import { MessageAudience, MessageSender } from '../dispute.enums';

@Entity()
export class DisputeMessage {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @Enum(() => MessageSender)
  senderType!: MessageSender;

  @ManyToOne(() => User, { nullable: true })
  senderUser?: User;

  @ManyToOne(() => Admin, { nullable: true })
  senderAdmin?: Admin;

  /** Admin messages only. Party messages are visible to admins alone. */
  @Enum({ items: () => MessageAudience, nullable: true })
  audience?: MessageAudience;

  @Property({ type: 'text' })
  body!: string;

  @Property({ default: false })
  isRead: boolean & Opt = false;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  createdAt?: Date;
}
