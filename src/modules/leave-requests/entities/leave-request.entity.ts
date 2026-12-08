import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Employee } from '../../employees/entities/employee.entity';
import { OrganizationalUnit } from '../../department/entities/organizational-unit.entity';
import { Regional } from '../../regional/entities/regional.entity';
import {
  LeaveRequestStage,
  LeaveRequestStatus,
  LeaveRequestType,
  LeaveMarriageType,
  LeaveReasonType,
  LeaveRelationship,
} from '../enums/leave-request.enums';
import { LeaveVacationImpact } from './leave-vacation-impact.entity';
import { LeaveRequestDocument } from './leave-request-document.entity';
import { LeaveLegalRegime } from '../leave-legal-catalog';

@Entity('leave_requests')
export class LeaveRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'request_number', type: 'varchar', length: 20, unique: true })
  requestNumber: string;

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId: string;

  @ManyToOne(() => Employee, { nullable: false })
  @JoinColumn({ name: 'employee_id' })
  employee: Employee;

  @Column({ name: 'area_id', type: 'uuid' })
  areaId: string;

  @ManyToOne(() => OrganizationalUnit, { nullable: false })
  @JoinColumn({ name: 'area_id' })
  area: OrganizationalUnit;

  @Column({ name: 'regional_id', type: 'uuid' })
  regionalId: string;

  @ManyToOne(() => Regional, { nullable: false })
  @JoinColumn({ name: 'regional_id' })
  regional: Regional;

  @Column({ name: 'start_date', type: 'date' })
  startDate: string;

  @Column({ name: 'end_date', type: 'date' })
  endDate: string;

  @Column({ name: 'business_days', type: 'int' })
  businessDays: number;

  @Column({ type: 'enum', enum: LeaveRequestType })
  type: LeaveRequestType;

  @Column({ name: 'reason_type', type: 'enum', enum: LeaveReasonType, default: LeaveReasonType.PERSONAL })
  reasonType: LeaveReasonType;

  @Column({ name: 'legal_regime', type: 'varchar', length: 20, default: LeaveLegalRegime.AGREEMENT })
  legalRegime: LeaveLegalRegime;

  @Column({ type: 'enum', enum: LeaveRelationship, nullable: true })
  relationship: LeaveRelationship | null;

  @Column({ name: 'different_domicile', default: false })
  differentDomicile: boolean;

  @Column({ name: 'marriage_type', type: 'varchar', length: 20, nullable: true })
  marriageType: LeaveMarriageType | null;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'enum', enum: LeaveRequestStage })
  stage: LeaveRequestStage;

  @Column({ type: 'enum', enum: LeaveRequestStatus })
  status: LeaveRequestStatus;

  @Column({ name: 'regional_manager_employee_id', type: 'uuid', nullable: true })
  regionalManagerEmployeeId: string | null;

  @Column({ name: 'regional_status', type: 'enum', enum: LeaveRequestStatus, default: LeaveRequestStatus.PENDING })
  regionalStatus: LeaveRequestStatus;

  @Column({ name: 'regional_observation', type: 'text', nullable: true })
  regionalObservation: string | null;

  @Column({ name: 'regional_reviewed_at', type: 'timestamp', nullable: true })
  regionalReviewedAt: Date | null;

  @Column({ name: 'area_manager_employee_id', type: 'uuid', nullable: true })
  areaManagerEmployeeId: string | null;

  @Column({ name: 'area_status', type: 'enum', enum: LeaveRequestStatus, default: LeaveRequestStatus.PENDING })
  areaStatus: LeaveRequestStatus;

  @Column({ name: 'area_observation', type: 'text', nullable: true })
  areaObservation: string | null;

  @Column({ name: 'area_reviewed_at', type: 'timestamp', nullable: true })
  areaReviewedAt: Date | null;

  @Column({ name: 'hr_employee_id', type: 'uuid', nullable: true })
  hrEmployeeId: string | null;

  @ManyToOne(() => Employee, { nullable: true })
  @JoinColumn({ name: 'hr_employee_id' })
  hrEmployee: Employee | null;

  @Column({ name: 'hr_status', type: 'enum', enum: LeaveRequestStatus })
  hrStatus: LeaveRequestStatus;

  @Column({ name: 'hr_observation', type: 'text', nullable: true })
  hrObservation: string | null;

  @Column({ name: 'hr_reviewed_at', type: 'timestamp', nullable: true })
  hrReviewedAt: Date | null;

  @Column({ name: 'liaison_review_required', default: false })
  liaisonReviewRequired: boolean;

  @Column({ name: 'liaison_employee_id', type: 'uuid', nullable: true })
  liaisonEmployeeId: string | null;

  @Column({ name: 'liaison_regional_id', type: 'uuid', nullable: true })
  liaisonRegionalId: string | null;

  @Column({ name: 'liaison_status', type: 'varchar', length: 20, nullable: true })
  liaisonStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | null;

  @Column({ name: 'liaison_observation', type: 'text', nullable: true })
  liaisonObservation: string | null;

  @Column({ name: 'liaison_reviewed_at', type: 'timestamp', nullable: true })
  liaisonReviewedAt: Date | null;

  @Column({ name: 'classification_history', type: 'jsonb', default: () => "'[]'::jsonb" })
  classificationHistory: Array<{
    changedAt: string;
    changedByEmployeeId: string;
    correctionReason: string;
    previous: Record<string, unknown>;
    current: Record<string, unknown>;
  }>;

  @Column({ name: 'director_employee_id', type: 'uuid', nullable: true })
  directorEmployeeId: string | null;

  @ManyToOne(() => Employee, { nullable: true })
  @JoinColumn({ name: 'director_employee_id' })
  directorEmployee: Employee | null;

  @Column({ name: 'director_status', type: 'enum', enum: LeaveRequestStatus })
  directorStatus: LeaveRequestStatus;

  @Column({ name: 'director_observation', type: 'text', nullable: true })
  directorObservation: string | null;

  @Column({ name: 'director_reviewed_at', type: 'timestamp', nullable: true })
  directorReviewedAt: Date | null;

  @Column({ name: 'vacation_impact_applied', default: false })
  vacationImpactApplied: boolean;

  @Column({ name: 'vacation_impact_applied_at', type: 'timestamp', nullable: true })
  vacationImpactAppliedAt: Date | null;

  @OneToMany(() => LeaveVacationImpact, (impact) => impact.leaveRequest)
  vacationImpacts: LeaveVacationImpact[];

  @OneToMany(() => LeaveRequestDocument, (document) => document.leaveRequest)
  documents: LeaveRequestDocument[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
