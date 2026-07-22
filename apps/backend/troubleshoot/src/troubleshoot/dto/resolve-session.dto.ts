import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';

export class ResolveSessionDto {
  @ApiProperty({ description: 'Text describing how the issue was resolved' })
  @IsString()
  @IsNotEmpty()
  resolution!: string;
}
