import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ConfidentialityLevel } from '../../../generated/prisma/client';
import {
  emptyToNull,
  nullableIsoDate,
  nullableNumber,
  provided,
  providedAndNotNull,
  toIsoDate,
  toNumber,
  trimString,
} from './document-fields';

const POSTGRES_INT_MAX = 2147483647;

const CLEAR_NOTE =
  'Send an empty string (multipart) or null (JSON) to clear the value.';

/**
 * Multipart form fields of `PATCH /api/v1/documents/:id`; every field is
 * optional and the PDF (`file`) is optional. `status` cannot be changed here.
 */
export class UpdateDocumentDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @ValidateIf(provided)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  documentNumber?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 500 })
  @ValidateIf(provided)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string;

  @ApiPropertyOptional({
    maxLength: 10000,
    nullable: true,
    description: `Summary. ${CLEAR_NOTE}`,
  })
  @ValidateIf(providedAndNotNull)
  @Transform(({ value }: { value: unknown }) =>
    emptyToNull({ value: trimString({ value }) }),
  )
  @IsString()
  @MaxLength(10000)
  summary?: string | null;

  @ApiPropertyOptional({
    maxLength: 10000,
    nullable: true,
    description: `What changed compared with the previous version. ${CLEAR_NOTE}`,
  })
  @ValidateIf(providedAndNotNull)
  @Transform(({ value }: { value: unknown }) =>
    emptyToNull({ value: trimString({ value }) }),
  )
  @IsString()
  @MaxLength(10000)
  changeSummary?: string | null;

  @ApiPropertyOptional({
    type: String,
    description:
      'ISO date or date-time. Changing it recomputes publishedYear (Asia/Vientiane).',
  })
  @ValidateIf(provided)
  @Transform(toIsoDate)
  @IsDate({ message: 'effectiveDate must be an ISO 8601 date or date-time' })
  effectiveDate?: Date;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: `ISO date or date-time, must not precede the resulting effectiveDate. ${CLEAR_NOTE}`,
  })
  @ValidateIf(providedAndNotNull)
  @Transform(nullableIsoDate)
  @IsDate({ message: 'expiryDate must be an ISO 8601 date or date-time' })
  expiryDate?: Date | null;

  @ApiPropertyOptional({ type: Number, minimum: 1 })
  @ValidateIf(provided)
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(POSTGRES_INT_MAX)
  categoryId?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    nullable: true,
    description: `Must belong to the resulting category and be active. ${CLEAR_NOTE}`,
  })
  @ValidateIf(providedAndNotNull)
  @Transform(nullableNumber)
  @IsInt()
  @Min(1)
  @Max(POSTGRES_INT_MAX)
  typeId?: number | null;

  @ApiPropertyOptional({ enum: ConfidentialityLevel })
  @ValidateIf(provided)
  @IsEnum(ConfidentialityLevel)
  confidentialityLevel?: ConfidentialityLevel;
}

/** Swagger-only: documents the multipart body including the optional file part. */
export class UpdateDocumentFormDto extends UpdateDocumentDto {
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description:
      'Replacement PDF (max 50 MB), DRAFT documents only: once a document has been published its PDF is kept as the legal record and a change needs a new revision (POST /documents/:id/revisions).',
  })
  file?: unknown;
}
