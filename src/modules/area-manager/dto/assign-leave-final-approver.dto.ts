import { IsDateString, IsUUID } from 'class-validator';

export class AssignLeaveFinalApproverDto {
  @IsUUID()
  employee_id: string;

  @IsDateString()
  assignment_start_date: string;
}
