import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const normaliseCode = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,49}$/;

export class CreateCategoryDto {
  @ApiProperty({
    pattern: CODE_PATTERN.source,
    description: 'Trimmed and upper-cased. Immutable once created.',
  })
  @Transform(normaliseCode)
  @IsString()
  @Matches(CODE_PATTERN, {
    message:
      'code must start with a letter and contain only A-Z, 0-9 and underscores (2-50 characters)',
  })
  code!: string;

  @ApiProperty({ minLength: 1, maxLength: 255 })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  description?: string;
}
