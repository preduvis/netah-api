import { Entity, Enum, ManyToOne, PrimaryKey, Property } from '@mikro-orm/core';
import { Dispute } from './dispute.entity';
import { Admin } from 'src/admins/entities/admin.entity';
import {
  DisputeRole,
  EvidenceAssessment,
  EvidenceKind,
} from '../dispute.enums';

@Entity()
export class DisputeEvidence {
  @PrimaryKey()
  id!: number;

  @ManyToOne(() => Dispute)
  dispute!: Dispute;

  @Enum(() => DisputeRole)
  partyRole!: DisputeRole;

  @Enum(() => EvidenceKind)
  kind!: EvidenceKind;

  @Property({ length: 120 })
  title!: string;

  @Property({ length: 500, nullable: true })
  note?: string;

  /** Private storage key (Cloudinary public id). Null for structured kinds. */
  @Property({ nullable: true })
  fileKey?: string;

  @Property({ nullable: true })
  mimeType?: string;

  @Property({ nullable: true })
  sizeBytes?: number;

  @Property({ type: 'json', nullable: true })
  metadata?: Record<string, any>;

  /** ADMIN-ONLY. Never serialise into a client response. */
  @Enum({ items: () => EvidenceAssessment, nullable: true })
  adminAssessment?: EvidenceAssessment;

  @ManyToOne(() => Admin, { nullable: true })
  assessedBy?: Admin;

  @Property({ type: 'timestamptz', nullable: true })
  assessedAt?: Date;

  @Property({ type: 'timestamptz', onCreate: () => new Date() })
  createdAt?: Date;
}
