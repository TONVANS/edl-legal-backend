import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CreateDocumentDto } from './create-document.dto';
import { emptyToUndefined, trimString } from './document-fields';

/**
 * Multipart form fields of `POST /api/v1/documents/:id/revisions` (the PDF is
 * the `file` part). A revision needs its own document number and effective
 * date; every other field defaults to the source version's value, except
 * expiryDate, which defaults to none.
 */
export class CreateRevisionDto extends IntersectionType(
  PickType(CreateDocumentDto, ['documentNumber', 'effectiveDate'] as const),
  PartialType(
    OmitType(CreateDocumentDto, ['documentNumber', 'effectiveDate'] as const),
  ),
) {
  @ApiPropertyOptional({
    maxLength: 10000,
    description:
      'What changed compared with the previous version (optional, shown to employees).',
  })
  @Transform(({ value }: { value: unknown }) =>
    emptyToUndefined({ value: trimString({ value }) }),
  )
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  changeSummary?: string;
}

/** Swagger-only: documents the multipart body including the file part. */
export class CreateRevisionFormDto extends CreateRevisionDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      'The PDF of the new version (max 50 MB, validated by content).',
  })
  file!: unknown;
}
