import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { TeleworkReport } from './telework-report.entity';

@Entity('telework_report_upload_links')
export class TeleworkReportUploadLink {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) report_id: string;
  @Column({ type: 'varchar', length: 64, unique: true }) token_hash: string;
  @Column({ type: 'timestamp' }) expires_at: Date;
  @Column({ type: 'timestamp', nullable: true }) used_at: Date | null;
  @ManyToOne(() => TeleworkReport, (report) => report.upload_links, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'report_id' })
  report: TeleworkReport;
  @CreateDateColumn({ name: 'created_at' }) created_at: Date;
}
