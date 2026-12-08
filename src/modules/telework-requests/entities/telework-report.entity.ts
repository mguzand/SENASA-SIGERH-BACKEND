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
import { TeleworkRequest } from './telework-request.entity';
import { TeleworkReportUploadLink } from './telework-report-upload-link.entity';

@Entity('telework_reports')
export class TeleworkReport {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) request_id: string;
  @Column({ type: 'date' }) week_start: string;
  @Column({ type: 'date' }) week_end: string;
  @Column({ type: 'text', nullable: true }) subject: string | null;
  @Column({ type: 'text', nullable: true }) file_path: string | null;
  @Column({ type: 'varchar', length: 150, nullable: true }) original_name:
    | string
    | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) mime_type:
    | string
    | null;
  @Column({ type: 'timestamp', nullable: true }) submitted_at: Date | null;
  @ManyToOne(() => TeleworkRequest, (request) => request.reports, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'request_id' })
  request: TeleworkRequest;
  @OneToMany(() => TeleworkReportUploadLink, (link) => link.report)
  upload_links: TeleworkReportUploadLink[];
  @CreateDateColumn({ name: 'created_at' }) created_at: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updated_at: Date;
}
