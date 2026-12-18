import { IsIn, IsInt, IsOptional, IsUrl, Max, Min } from 'class-validator';

/** Configuration for the non-destructive, allowlisted HTTP health probe. */
export class ValidationProbeConfigDto {
  @IsUrl({ protocols: ['https'], require_protocol: true })
  url!: string;

  @IsOptional()
  @IsIn(['GET', 'HEAD'])
  method?: 'GET' | 'HEAD';

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(30000)
  timeoutMs?: number;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(599)
  expectedStatus?: number;
}
