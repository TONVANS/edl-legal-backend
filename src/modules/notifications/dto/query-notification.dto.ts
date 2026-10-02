import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class QueryNotificationDto {
  @ApiPropertyOptional({
    description:
      'BigInt cursor ID for pagination (fetches items before this ID)',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Number of records to fetch (1-100, default 20)',
    default: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Filter notification logs by document ID',
  })
  @IsOptional()
  @IsUUID('4')
  documentId?: string;
}
