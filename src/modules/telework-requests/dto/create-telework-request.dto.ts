import {
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  IsBoolean,
} from 'class-validator';

export class CreateTeleworkRequestDto {
  @IsOptional() @IsBoolean() use_authorization?: boolean;
  @IsDateString() start_date: string;
  @IsDateString() end_date: string;
  @IsString() @IsNotEmpty() @MaxLength(1000) reason: string;
  @IsOptional() @IsString() @MaxLength(14_500_000) support_base64?: string;
  @IsOptional() @IsString() @MaxLength(150) support_original_name?: string;
}
