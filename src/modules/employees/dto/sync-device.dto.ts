import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { DeviceType } from '../../../generated/prisma/client';

export class SyncDeviceDto {
  @ApiProperty({
    description: 'Active FCM registration token from the mobile device',
    maxLength: 500,
    example: 'dK3...f9',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  fcmToken!: string;

  @ApiPropertyOptional({
    enum: DeviceType,
    enumName: 'DeviceType',
    description: 'Client device platform',
    example: DeviceType.ANDROID,
    default: DeviceType.ANDROID,
  })
  @IsEnum(DeviceType)
  @IsOptional()
  platform?: DeviceType;
}
