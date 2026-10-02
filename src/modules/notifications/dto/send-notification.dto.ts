import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsUUID } from 'class-validator';

export class SendNotificationDto {
  @ApiProperty({
    description: 'UUID of the document to broadcast to employees',
    example: 'd3b07384-d113-4944-9c8e-aa1234567890',
  })
  @IsUUID('4')
  @IsNotEmpty()
  documentId!: string;
}
