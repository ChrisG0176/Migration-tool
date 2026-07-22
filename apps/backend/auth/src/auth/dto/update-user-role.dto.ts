import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString } from 'class-validator';

export class UpdateUserRoleDto {
  @ApiProperty({
    description: 'Role to assign to the user',
    enum: ['admin', 'engineer', 'viewer'],
    example: 'engineer',
  })
  @IsString()
  @IsIn(['admin', 'engineer', 'viewer'])
  role!: string;
}
