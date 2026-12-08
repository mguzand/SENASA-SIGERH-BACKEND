import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Employee } from '../../employees/entities/employee.entity';

export enum AdvanceAuthorizationType { VACATION = 'VACATION', LEAVE = 'LEAVE', TELEWORK = 'TELEWORK' }

@Entity('request_advance_authorizations')
export class RequestAdvanceAuthorization {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'employee_id', type: 'uuid' }) employeeId: string;
  @ManyToOne(() => Employee, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'employee_id' }) employee: Employee;
  @Column({ name: 'authorized_by_employee_id', type: 'uuid' }) authorizedByEmployeeId: string;
  @ManyToOne(() => Employee, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'authorized_by_employee_id' }) authorizedBy: Employee;
  @Column({ name: 'request_type', type: 'varchar', length: 20 }) requestType: AdvanceAuthorizationType;
  @Column({ name: 'start_date', type: 'date' }) startDate: string;
  @Column({ name: 'end_date', type: 'date' }) endDate: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive: boolean;
  @Column({ name: 'used_at', type: 'timestamp', nullable: true }) usedAt: Date | null;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;
}
