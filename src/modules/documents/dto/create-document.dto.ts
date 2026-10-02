import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ConfidentialityLevel } from '../../../generated/prisma/client';
import {
  emptyToUndefined,
  optionalIsoDate,
  toIsoDate,
  toNumber,
  trimString,
  optionalNumber,
} from './document-fields';

const POSTGRES_INT_MAX = 2147483647;

/** Multipart form fields of `POST /api/v1/documents` (the PDF is the `file` part). */
export class CreateDocumentDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 100,
    description: 'Reference number, unique, e.g. 0725/EDL.HR.',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  documentNumber!: string;

  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title!: string;

  @ApiPropertyOptional({ maxLength: 10000 })
  @Transform(({ value }: { value: unknown }) =>
    emptyToUndefined({ value: trimString({ value }) }),
  )
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  summary?: string;

  @ApiProperty({
    type: String,
    example: '2026-01-31T00:00:00+07:00',
    description:
      'ISO date (`2026-01-31`, read as UTC) or date-time with a zone. publishedYear is derived from it in Asia/Vientiane.',
  })
  @Transform(toIsoDate)
  @IsDate({ message: 'effectiveDate must be an ISO 8601 date or date-time' })
  effectiveDate!: Date;

  @ApiPropertyOptional({
    type: String,
    description: 'ISO date or date-time; must not precede effectiveDate.',
  })
  @Transform(optionalIsoDate)
  @IsOptional()
  @IsDate({ message: 'expiryDate must be an ISO 8601 date or date-time' })
  expiryDate?: Date;

  @ApiProperty({ type: Number, minimum: 1 })
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(POSTGRES_INT_MAX)
  categoryId!: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    description: 'Must belong to categoryId and be active.',
  })
  @Transform(optionalNumber)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(POSTGRES_INT_MAX)
  typeId?: number;

  @ApiPropertyOptional({
    enum: ConfidentialityLevel,
    default: ConfidentialityLevel.INTERNAL,
  })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEnum(ConfidentialityLevel)
  confidentialityLevel?: ConfidentialityLevel;
}

/** Swagger-only: documents the multipart body including the file part. */
export class CreateDocumentFormDto extends CreateDocumentDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description: 'The PDF file (max 50 MB, validated by content).',
  })
  file!: unknown;
}
