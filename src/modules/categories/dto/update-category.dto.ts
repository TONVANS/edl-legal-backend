import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

// `ValidateIf(v !== undefined)` instead of `IsOptional`: an explicit `null`
// must fail validation rather than slip through to the database.
const provided = (_: unknown, value: unknown) => value !== undefined;

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** `code` is immutable: sending it fails the whitelist (400). */
export class UpdateCategoryDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 255 })
  @ValidateIf(provided)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({
    maxLength: 2000,
    nullable: true,
    description: 'Send null or an empty string to clear.',
  })
  @ValidateIf(
    (_: unknown, value: unknown) => value !== undefined && value !== null,
  )
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsBoolean()
  isActive?: boolean;
}
