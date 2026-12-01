import { Type } from 'class-transformer';
import { IsArray, IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ValidationWaiverDto {
  @ApiProperty() @IsString() @IsNotEmpty() validationId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() reason!: string;
}

export class AcceptValidationDto {
  @ApiProperty({ type: [ValidationWaiverDto], required: false })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ValidationWaiverDto)
  waivers: ValidationWaiverDto[] = [];
}
