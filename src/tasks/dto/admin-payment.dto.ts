import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaymentStatus } from '../entities/payment.entity';

export const PAYMENT_SORT_FIELDS = [
  'updatedAt',
  'createdAt',
  'totalAmount',
  'status',
] as const;

export class ListPaymentsQueryDto {
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  /** Matches reference, task title, and party names. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Updated on/after (ISO date). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Updated on/before (ISO date). */
  @IsOptional()
  @IsDateString()
  to?: string;

  /** field:dir, e.g. updatedAt:desc (default), totalAmount:asc */
  @IsOptional()
  @IsString()
  sort?: string;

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
}

export class ReleaseEscrowDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(10, { message: 'Note must be at least 10 characters' })
  @MaxLength(1000)
  note!: string;

  /** Tell both parties (default true). */
  @IsOptional()
  @IsBoolean()
  notifyUsers?: boolean;
}

export class RefundEscrowDto {
  @IsEnum(['TASK_CANCELLED', 'RUNNER_NO_SHOW', 'DISPUTE_RESOLVED', 'OTHER'])
  reason!: 'TASK_CANCELLED' | 'RUNNER_NO_SHOW' | 'DISPUTE_RESOLVED' | 'OTHER';

  @IsString()
  @IsNotEmpty()
  @MinLength(10, { message: 'Note must be at least 10 characters' })
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsBoolean()
  notifyUsers?: boolean;
}
