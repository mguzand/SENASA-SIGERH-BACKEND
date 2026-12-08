import { IsDateString, IsEnum, IsUUID } from 'class-validator';
import { AdvanceAuthorizationType } from '../entities/request-advance-authorization.entity';
export class CreateRequestAdvanceAuthorizationDto {
  @IsUUID() employeeId: string;
  @IsEnum(AdvanceAuthorizationType) requestType: AdvanceAuthorizationType;
  @IsDateString() startDate: string;
  @IsDateString() endDate: string;
}
