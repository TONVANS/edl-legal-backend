import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class MobileSessionDto {
  @ApiProperty({
    description:
      'EDL employee business ID (e.g. EDL-0789). Must not have leading or trailing spaces.',
    example: 'EDL-0789',
    maxLength: 50,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^\S(?:.*\S)?$/, {
    message: 'employeeId must not have leading or trailing whitespace',
  })
  employeeId!: string;

  @ApiProperty({
    description: 'Employee full name (supports Lao UTF-8)',
    example: 'ສົມພອນ ແກ້ວມະນີ',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(/\S/, { message: 'fullName must not be blank' })
  fullName!: string;

  @ApiPropertyOptional({
    description: 'Department name',
    example: 'ຝ່າຍບຸກຄະລາກອນ',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({
    description: 'Branch / provincial office',
    example: 'ສຳນັກງານໃຫຍ່',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  branch?: string;

  @ApiPropertyOptional({
    description: 'Employee email address',
    example: 'somphone@edl.com.la',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({
    description: 'Employee phone number',
    example: '02055551234',
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;
}
