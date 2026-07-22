import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional({
    description: 'Display name shown in the UI',
    example: 'Jane Engineer',
  })
  @IsString()
  @IsOptional()
  displayName?: string;

  @ApiPropertyOptional({
    description: 'Preferred locale (ISO 639-1)',
    enum: ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt'],
    example: 'en',
  })
  @IsString()
  @IsOptional()
  @IsIn(['en', 'de', 'fr', 'es', 'it', 'nl', 'pt'])
  locale?: string;
}
