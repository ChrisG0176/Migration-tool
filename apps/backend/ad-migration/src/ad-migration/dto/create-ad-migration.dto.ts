import { IsString, IsNotEmpty, IsOptional, IsNumber, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateAdMigrationDto {
  @ApiProperty() @IsString() @IsNotEmpty() projectId!: string;
  @ApiProperty({ required: false }) @IsString() @IsOptional() sourceOu?: string;
  @ApiProperty({ required: false }) @IsString() @IsOptional() targetDomain?: string;
  @ApiProperty({ required: false }) @IsNumber() @Min(0) @IsOptional() usersCount?: number;
  @ApiProperty({ required: false }) @IsNumber() @Min(0) @IsOptional() groupsCount?: number;
  @ApiProperty({ required: false }) @IsNumber() @Min(0) @IsOptional() computersCount?: number;
  @ApiProperty({ required: false }) @IsNumber() @Min(0) @IsOptional() gpoPoliciesCount?: number;
  @ApiProperty({ required: false }) @IsString() @IsOptional() notes?: string;
}
