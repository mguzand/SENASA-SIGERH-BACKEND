import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { LeaveMarriageType, LeaveReasonType, LeaveRelationship, LeaveRequestType } from '../enums/leave-request.enums';

export class LeaveDocumentDto {
  @IsString() code: string;
  @IsString() @MaxLength(180) name: string;
  @IsString() mimeType: string;
  @IsString() base64: string;
}

export class CreateLeaveRequestDto {
  @IsOptional()
  @IsBoolean()
  useAuthorization?: boolean;

  @IsEnum(LeaveRequestType)
  type: LeaveRequestType;

  @IsEnum(LeaveReasonType)
  reasonType: LeaveReasonType;

  @ValidateIf((value) => [LeaveReasonType.DEATH, LeaveReasonType.IHSS, LeaveReasonType.FAMILY_CARE].includes(value.reasonType))
  @IsEnum(LeaveRelationship)
  relationship?: LeaveRelationship;

  @IsOptional()
  @IsBoolean()
  differentDomicile?: boolean;

  @ValidateIf((value) => value.reasonType === LeaveReasonType.MARRIAGE)
  @IsEnum(LeaveMarriageType)
  marriageType?: LeaveMarriageType;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LeaveDocumentDto)
  documents: LeaveDocumentDto[];
}
