import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { AdminRole } from '../../../generated/prisma/client';

// `ValidateIf(v !== undefined)` instead of `IsOptional`: an explicit `null`
// must fail validation rather than slip through to the database.
const provided = (_: unknown, value: unknown) => value !== undefined;

export class UpdateAdminUserDto {
  @ApiPropertyOptional({ maxLength: 255, description: 'Stored lower-cased.' })
  @ValidateIf(provided)
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @ValidateIf(provided)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fullName?: string;

  @ApiPropertyOptional({ enum: AdminRole })
  @ValidateIf(provided)
  @IsEnum(AdminRole)
  role?: AdminRole;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsBoolean()
  isActive?: boolean;
}
