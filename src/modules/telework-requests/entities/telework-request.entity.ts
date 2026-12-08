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
import { TeleworkReport } from './telework-report.entity';

export enum TeleworkRequestStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export enum TeleworkRequestStage {
  BOSS_REVIEW = 'BOSS_REVIEW',
  HR_REVIEW = 'HR_REVIEW',
  COMPLETED = 'COMPLETED',
}

@Entity('telework_requests')
export class TeleworkRequest {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) employee_id: string;
  @Column({ type: 'uuid' }) area_id: string;
  @Column({ type: 'uuid', nullable: true }) regional_id: string | null;
  @Column({ type: 'date' }) start_date: string;
  @Column({ type: 'date' }) end_date: string;
  @Column({ type: 'text' }) reason: string;
  @Column({ type: 'text', nullable: true }) support_file_path: string | null;
  @Column({ type: 'varchar', length: 150, nullable: true })
  support_original_name: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true })
  support_mime_type: string | null;
  @Column({
    type: 'varchar',
    length: 20,
    default: TeleworkRequestStage.BOSS_REVIEW,
  })
  stage: TeleworkRequestStage;
  @Column({
    type: 'varchar',
    length: 20,
    default: TeleworkRequestStatus.PENDING,
  })
  status: TeleworkRequestStatus;

  @Column({ type: 'uuid', nullable: true }) boss_employee_id: string | null;
  @Column({
    type: 'varchar',
    length: 20,
    default: TeleworkRequestStatus.PENDING,
  })
  boss_status: TeleworkRequestStatus;
  @Column({ type: 'text', nullable: true }) boss_observation: string | null;
  @Column({ type: 'timestamp', nullable: true }) boss_reviewed_at: Date | null;

  @Column({ type: 'uuid', nullable: true }) hr_employee_id: string | null;
  @Column({
    type: 'varchar',
    length: 20,
    default: TeleworkRequestStatus.PENDING,
  })
  hr_status: TeleworkRequestStatus;
  @Column({ type: 'text', nullable: true }) hr_observation: string | null;
  @Column({ type: 'timestamp', nullable: true }) hr_reviewed_at: Date | null;

  @ManyToOne(() => Employee)
  @JoinColumn({ name: 'employee_id' })
  employee: Employee;
  @ManyToOne(() => Employee)
  @JoinColumn({ name: 'boss_employee_id' })
  boss_employee: Employee | null;
  @ManyToOne(() => Employee)
  @JoinColumn({ name: 'hr_employee_id' })
  hr_employee: Employee | null;
  @OneToMany(() => TeleworkReport, (report) => report.request)
  reports: TeleworkReport[];
  @CreateDateColumn({ name: 'created_at' }) created_at: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updated_at: Date;
}
