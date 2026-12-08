import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UploadTeleworkReportDto {
  @IsString() @IsNotEmpty() @MaxLength(500) subject: string;
  @IsString() @IsNotEmpty() @MaxLength(14_500_000) base64: string;
  @IsString() @IsNotEmpty() @MaxLength(150) original_name: string;
}
