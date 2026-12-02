import { Entity, ManyToOne, PrimaryKey, Property } from '@mikro-orm/core';
import { Dispute } from './dispute.entity';
import { Admin } from 'src/admins/entities/admin.entity';

/** Internal admin notes. Never exposed to clients. */
@Entity()
export class DisputeNote {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @ManyToOne(() => Admin, { nullable: true })
  admin?: Admin;

  @Property({ type: 'text' })
  body!: string;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  createdAt?: Date;
}
