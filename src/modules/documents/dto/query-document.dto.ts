import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  ConfidentialityLevel,
  DocumentStatus,
} from '../../../generated/prisma/client';
import { toNumber, trimString } from './document-fields';

export const DOCUMENT_SORT_FIELDS = [
  'effectiveDate',
  'createdAt',
  'updatedAt',
  'title',
] as const;
export type DocumentSortField = (typeof DOCUMENT_SORT_FIELDS)[number];

export class QueryDocumentDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description:
      'Case-insensitive substring match on title, documentNumber and summary.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  keyword?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  categoryId?: number;

  @ApiPropertyOptional({ type: Number, minimum: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  typeId?: number;

  @ApiPropertyOptional({ type: Number, example: 2026 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1000)
  @Max(9999)
  publishedYear?: number;

  @ApiPropertyOptional({ enum: DocumentStatus })
  @IsOptional()
  @IsEnum(DocumentStatus)
  status?: DocumentStatus;

  @ApiPropertyOptional({ enum: ConfidentialityLevel })
  @IsOptional()
  @IsEnum(ConfidentialityLevel)
  confidentialityLevel?: ConfidentialityLevel;

  @ApiPropertyOptional({
    enum: DOCUMENT_SORT_FIELDS,
    default: 'createdAt',
  })
  @IsOptional()
  @IsEnum(DOCUMENT_SORT_FIELDS)
  sortBy: DocumentSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsEnum(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
