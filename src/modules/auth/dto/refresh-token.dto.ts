import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** Used by refresh and logout: falls back to the `edms_refresh` cookie. */
export class RefreshTokenDto {
  @ApiPropertyOptional({ description: 'Defaults to the edms_refresh cookie' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken?: string;
}
