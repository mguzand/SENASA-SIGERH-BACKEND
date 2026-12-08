import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewTeleworkRequestDto {
  @IsIn(['APPROVED', 'REJECTED']) decision: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(1000) observation?: string;
}
