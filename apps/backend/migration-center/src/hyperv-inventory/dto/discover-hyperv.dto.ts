import { IsString, IsOptional, IsNumber, IsBoolean } from 'class-validator';

export class DiscoverHyperVDto {
  @IsString()
  migrationProjectId!: string;

  @IsString()
  host!: string;

  @IsString()
  username!: string;

  @IsString()
  password!: string;

  @IsOptional()
  @IsString()
  domain?: string;

  @IsOptional()
  @IsNumber()
  winrmPort?: number;

  @IsOptional()
  @IsString()
  winrmScheme?: 'http' | 'https';

  @IsOptional()
  @IsBoolean()
  ignoreSslErrors?: boolean;
}
