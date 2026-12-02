import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  DisputeReason,
  DisputeRole,
  DisputeSeverity,
  DisputeStatus,
  EvidenceAssessment,
  FollowUp,
  MessageAudience,
  ResolutionOutcome,
} from '../dispute.enums';

export const QUEUES = [
  'active',
  'mine',
  'unassigned',
  'waiting',
  'escalated',
  'resolved',
] as const;
export type DisputeQueue = (typeof QUEUES)[number];

export class ListDisputesQueryDto {
  @IsOptional()
  @IsEnum(QUEUES)
  queue?: DisputeQueue;

  @IsOptional()
  @IsEnum(DisputeStatus)
  status?: DisputeStatus;

  @IsOptional()
  @IsEnum(DisputeSeverity)
  severity?: DisputeSeverity;

  @IsOptional()
  @IsEnum(DisputeReason)
  reason?: DisputeReason;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @IsString()
  sort?: string;

  @IsOptional()
  @IsEnum(['csv'])
  format?: 'csv';
}

export class AssignDisputeDto {
  /** null unassigns. */
  @IsOptional()
  @IsInt()
  adminId!: number | null;
}

export class RequestInfoDto {
  @IsEnum(DisputeRole)
  from!: DisputeRole;

  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  respondWithinHours?: number;
}

export class EscalateDisputeDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class ReopenDisputeDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class ResolveDisputeDto {
  @IsEnum(ResolutionOutcome)
  outcome!: ResolutionOutcome;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  posterAmount!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  runnerAmount!: number;

  // Length is checked in the service so we can return RATIONALE_TOO_SHORT.
  @IsString()
  @MaxLength(2000)
  rationale!: string;

  @IsOptional()
  @IsBoolean()
  notify?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(FollowUp, { each: true })
  followUps?: FollowUp[];
}

export class AdminSendMessageDto {
  @IsEnum(MessageAudience)
  to!: MessageAudience;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  text!: string;
}

export class AddNoteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  text!: string;
}

export class AssessEvidenceDto {
  @Transform(({ value }) => (value === undefined ? null : value))
  @ValidateIf((o) => o.assessment !== null)
  @IsEnum(EvidenceAssessment)
  assessment!: EvidenceAssessment | null;
}

export class SetSeverityDto {
  @IsEnum(DisputeSeverity)
  severity!: DisputeSeverity;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
