// ProWinTech Migration Suite — dns service — cutover step DTO
import { IsInt, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CutoverDto {
  @ApiProperty() @IsInt() @Min(1) step!: number;
}
