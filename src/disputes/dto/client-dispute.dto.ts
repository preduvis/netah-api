import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  DisputeReason,
  EvidenceKind,
  RequestedOutcome,
} from '../dispute.enums';

export class CreateDisputeDto {
  /** Task public id (uuid). */
  @IsUUID()
  taskId!: string;

  @IsEnum(DisputeReason)
  reason!: DisputeReason;

  @IsString()
  @MinLength(30, { message: 'Please describe what happened (30+ characters)' })
  @MaxLength(2000)
  statement!: string;

  @IsEnum(RequestedOutcome)
  requestedOutcome!: RequestedOutcome;

  @ValidateIf((o) => o.requestedOutcome === RequestedOutcome.PARTIAL_REFUND)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  requestedAmount?: number;
}

export class RespondDisputeDto {
  @IsString()
  @MinLength(30, { message: 'Please describe your side (30+ characters)' })
  @MaxLength(2000)
  statement!: string;

  @IsEnum(RequestedOutcome)
  requestedOutcome!: RequestedOutcome;

  @ValidateIf((o) => o.requestedOutcome === RequestedOutcome.PARTIAL_REFUND)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  requestedAmount?: number;

  @IsOptional()
  @IsBoolean()
  acceptsClaim?: boolean;
}

export class AddEvidenceDto {
  @IsEnum(EvidenceKind)
  kind!: EvidenceKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  /** JSON string for multipart bodies (GPS points, chat message range…). */
  @IsOptional()
  @IsString()
  metadata?: string;
}

export class ClientSendMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  text!: string;
}

export class AppealDto {
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}

export class ListMyDisputesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}
