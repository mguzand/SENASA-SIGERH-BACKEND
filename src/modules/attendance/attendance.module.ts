import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from '../../common/common.module';
import { EmployeeExitPermit } from '../employee-exit-permits/entities/employee-exit-permit.entity';
import { Components } from '../components/entities/components.entity';
import { Employee } from '../employees/entities/employee.entity';
import { GovernmentVacationDay } from '../government-vacation-day/entities/government-vacation-day.entity';
import { EmployeeGovernmentVacationExclusion } from '../employee-government-vacation-exclusion/entities/employee-government-vacation-exclusion.entity';
import { Holiday } from '../holiday/entities/holiday.entity';
import { LeaveRequest } from '../leave-requests/entities/leave-request.entity';
import { VacationRequest } from '../vacation-request/entities/vacation-request.entity';
import { WatchesModule } from '../watches/watches.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { MonthlyAttendancePdfReport } from './reports/monthly-attendance.report';
import { MonthlyAttendanceExcelReport } from './reports/monthly-attendance-excel.report';
import { AreaManagerModule } from '../area-manager/area-manager.module';
import { TeleworkRequest } from '../telework-requests/entities/telework-request.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Employee,
      VacationRequest,
      EmployeeExitPermit,
      LeaveRequest,
      TeleworkRequest,
      Holiday,
      GovernmentVacationDay,
      EmployeeGovernmentVacationExclusion,
      Components,
    ]),
    WatchesModule,
    CommonModule,
    AreaManagerModule,
  ],
  controllers: [AttendanceController],
  providers: [
    AttendanceService,
    MonthlyAttendancePdfReport,
    MonthlyAttendanceExcelReport,
  ],
})
export class AttendanceModule implements OnModuleInit {
  constructor(private readonly attendanceService: AttendanceService) {}
  async onModuleInit() {
    await this.attendanceService.ensurePermissionComponent();
  }
}
