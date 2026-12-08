import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '../../common/services/storage.service';
import { sendRequestNotification } from '../../common/helpers/send-email.helper';
import { ApprovalRoutingService } from '../area-manager/approval-routing.service';
import { Employee } from '../employees/entities/employee.entity';
import { CreateTeleworkRequestDto } from './dto/create-telework-request.dto';
import { ReviewTeleworkRequestDto } from './dto/review-telework-request.dto';
import { UploadTeleworkReportDto } from './dto/upload-telework-report.dto';
import { TeleworkReport } from './entities/telework-report.entity';
import { TeleworkReportUploadLink } from './entities/telework-report-upload-link.entity';
import {
  TeleworkRequest,
  TeleworkRequestStage,
  TeleworkRequestStatus,
} from './entities/telework-request.entity';
import { RequestAdvanceAuthorizationsService } from '../request-advance-authorizations/request-advance-authorizations.service';
import { AdvanceAuthorizationType } from '../request-advance-authorizations/entities/request-advance-authorization.entity';

@Injectable()
export class TeleworkRequestsService {
  constructor(
    @InjectRepository(TeleworkRequest)
    private readonly requests: Repository<TeleworkRequest>,
    @InjectRepository(Employee)
    private readonly employees: Repository<Employee>,
    @InjectRepository(TeleworkReport)
    private readonly reports: Repository<TeleworkReport>,
    @InjectRepository(TeleworkReportUploadLink)
    private readonly uploadLinks: Repository<TeleworkReportUploadLink>,
    private readonly approvalRouting: ApprovalRoutingService,
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly advanceAuthorizations: RequestAdvanceAuthorizationsService,
  ) {}

  async create(dto: CreateTeleworkRequestDto, employeeId: string) {
    if (!employeeId)
      throw new ForbiddenException('No fue posible identificar al empleado.');
    if (dto.end_date < dto.start_date)
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha inicial.',
      );
    const employee = await this.employees.findOne({
      where: { id: employeeId },
    });
    if (!employee) throw new NotFoundException('Empleado no encontrado.');
    const advanceAuthorization = await this.advanceAuthorizations.requireIfNeeded(employeeId, AdvanceAuthorizationType.TELEWORK, dto.start_date, dto.use_authorization !== false);
    const overlap = await this.requests
      .createQueryBuilder('request')
      .where('request.employee_id = :employeeId', { employeeId })
      .andWhere('request.status IN (:...statuses)', {
        statuses: [
          TeleworkRequestStatus.PENDING,
          TeleworkRequestStatus.APPROVED,
        ],
      })
      .andWhere('request.start_date <= :end AND request.end_date >= :start', {
        start: dto.start_date,
        end: dto.end_date,
      })
      .getOne();
    if (overlap)
      throw new BadRequestException(
        'Ya existe una solicitud de teletrabajo para una o más fechas seleccionadas.',
      );

    const routing = await this.approvalRouting.resolve(employeeId, '');
    const support = dto.support_base64
      ? this.validateFile(dto.support_base64)
      : null;
    const saved = await this.requests.save(
      this.requests.create({
        employee_id: employeeId,
        area_id: routing.areaId,
        regional_id: routing.regionalId,
        start_date: dto.start_date,
        end_date: dto.end_date,
        reason: dto.reason.trim(),
        support_file_path: dto.support_base64
          ? this.storage.saveBase64File(
              dto.support_base64,
              'telework/support',
              `${employeeId}-${randomUUID()}.${support!.extension}`,
            )
          : null,
        support_original_name: dto.support_base64
          ? dto.support_original_name || `respaldo.${support!.extension}`
          : null,
        support_mime_type: support?.mimeType || null,
        stage: TeleworkRequestStage.BOSS_REVIEW,
        status: TeleworkRequestStatus.PENDING,
        boss_employee_id: routing.employeeId,
        boss_status: TeleworkRequestStatus.PENDING,
        hr_status: TeleworkRequestStatus.PENDING,
      }),
    );
    await this.advanceAuthorizations.consume(advanceAuthorization);
    return this.findOne(saved.id);
  }

  findMine(employeeId: string) {
    return this.requests.find({
      where: { employee_id: employeeId },
      relations: {
        employee: true,
        boss_employee: true,
        hr_employee: true,
        reports: true,
      },
      order: { created_at: 'DESC' },
    });
  }

  findBossInbox(employeeId: string) {
    return this.requests.find({
      where: {
        boss_employee_id: employeeId,
        stage: TeleworkRequestStage.BOSS_REVIEW,
      },
      relations: { employee: true, boss_employee: true, hr_employee: true },
      order: { created_at: 'DESC' },
    });
  }

  async findHrInbox(userId: string) {
    await this.assertModulePermission(userId, false);
    return this.requests.find({
      relations: {
        employee: true,
        boss_employee: true,
        hr_employee: true,
        reports: true,
      },
      order: { created_at: 'DESC' },
    });
  }

  async bossReview(
    id: string,
    dto: ReviewTeleworkRequestDto,
    reviewerId: string,
  ) {
    const request = await this.getEntity(id);
    if (request.boss_employee_id !== reviewerId)
      throw new ForbiddenException(
        'Esta solicitud no está asignada a este jefe.',
      );
    if (request.stage !== TeleworkRequestStage.BOSS_REVIEW)
      throw new BadRequestException(
        'La revisión de jefatura ya fue realizada.',
      );
    request.boss_status = dto.decision as TeleworkRequestStatus;
    request.boss_observation = dto.observation?.trim() || null;
    request.boss_reviewed_at = new Date();
    if (dto.decision === 'REJECTED') {
      request.status = TeleworkRequestStatus.REJECTED;
      request.stage = TeleworkRequestStage.COMPLETED;
    } else {
      request.stage = TeleworkRequestStage.HR_REVIEW;
    }
    await this.requests.save(request);
    return this.findOne(id);
  }

  async hrReview(
    id: string,
    dto: ReviewTeleworkRequestDto,
    reviewerId: string,
    userId: string,
  ) {
    await this.assertModulePermission(userId, true);
    const request = await this.getEntity(id);
    if (request.stage !== TeleworkRequestStage.HR_REVIEW)
      throw new BadRequestException(
        'La solicitud todavía no está pendiente de RR. HH.',
      );
    request.hr_employee_id = reviewerId;
    request.hr_status = dto.decision as TeleworkRequestStatus;
    request.hr_observation = dto.observation?.trim() || null;
    request.hr_reviewed_at = new Date();
    request.status = dto.decision as TeleworkRequestStatus;
    request.stage = TeleworkRequestStage.COMPLETED;
    await this.requests.save(request);
    if (dto.decision === 'APPROVED') await this.ensureWeeklyReports(request);
    return this.findOne(id);
  }

  async findOne(id: string) {
    const request = await this.requests.findOne({
      where: { id },
      relations: {
        employee: true,
        boss_employee: true,
        hr_employee: true,
        reports: true,
      },
    });
    if (!request)
      throw new NotFoundException('Solicitud de teletrabajo no encontrada.');
    return request;
  }

  private async getEntity(id: string) {
    const request = await this.requests.findOne({ where: { id } });
    if (!request)
      throw new NotFoundException('Solicitud de teletrabajo no encontrada.');
    return request;
  }

  async uploadReport(
    requestId: string,
    reportId: string,
    dto: UploadTeleworkReportDto,
    employeeId: string,
  ) {
    const request = await this.getOwnedApprovedRequest(requestId, employeeId);
    const report = await this.reports.findOne({
      where: { id: reportId, request_id: request.id },
    });
    if (!report) throw new NotFoundException('Informe semanal no encontrado.');
    await this.saveReportFile(report, dto);
    return this.findOne(request.id);
  }

  async emailUploadLink(
    requestId: string,
    reportId: string,
    employeeId: string,
  ) {
    const request = await this.getOwnedApprovedRequest(requestId, employeeId);
    const report = await this.reports.findOne({
      where: { id: reportId, request_id: request.id },
    });
    if (!report) throw new NotFoundException('Informe semanal no encontrado.');
    if (report.submitted_at)
      throw new BadRequestException('Este informe ya fue enviado.');
    const employee = await this.employees.findOne({
      where: { id: employeeId },
    });
    if (!employee?.email)
      throw new BadRequestException('El empleado no tiene correo registrado.');
    const token = randomBytes(32).toString('hex');
    const link = await this.uploadLinks.save(
      this.uploadLinks.create({
        report_id: report.id,
        token_hash: this.hashToken(token),
        expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000),
        used_at: null,
      }),
    );
    const webUrl = this.config.get<string>(
      'PUBLIC_FRONTEND_URL',
      'https://sigerh.senasa.gob.hn',
    );
    await sendRequestNotification(
      employee.email,
      'Adjuntar informe de teletrabajo',
      this.employeeName(employee),
      'Utiliza el siguiente enlace de un solo uso para adjuntar tu informe desde una computadora.',
      [
        `Semana: ${report.week_start} al ${report.week_end}`,
        'El enlace vence en 48 horas y quedará inutilizado después de cargar el archivo.',
      ],
      `${webUrl.replace(/\/$/, '')}/telework-report-upload/${token}`,
    );
    return {
      sent: true,
      expiresAt: link.expires_at,
      message: 'Enlace enviado al correo registrado.',
    };
  }

  async publicUploadInfo(token: string) {
    const link = await this.findUploadLink(token);
    return {
      used: Boolean(link.used_at),
      expired: link.expires_at.getTime() < Date.now(),
      weekStart: link.report.week_start,
      weekEnd: link.report.week_end,
      employeeName: this.employeeName(link.report.request.employee),
      submitted: Boolean(link.report.submitted_at),
    };
  }

  async publicUpload(token: string, dto: UploadTeleworkReportDto) {
    const link = await this.findUploadLink(token);
    if (link.used_at)
      throw new BadRequestException('Este enlace ya fue utilizado.');
    if (link.expires_at.getTime() < Date.now())
      throw new BadRequestException('Este enlace ya venció.');
    if (link.report.submitted_at)
      throw new BadRequestException('Este informe ya fue enviado.');
    await this.saveReportFile(link.report, dto);
    link.used_at = new Date();
    await this.uploadLinks.save(link);
    return { ok: true, message: 'Informe enviado correctamente.' };
  }

  private async ensureWeeklyReports(request: TeleworkRequest) {
    if (await this.reports.count({ where: { request_id: request.id } })) return;
    const ranges = this.weekRanges(request.start_date, request.end_date);
    await this.reports.save(
      ranges.map((range) =>
        this.reports.create({
          request_id: request.id,
          week_start: range.start,
          week_end: range.end,
          subject: null,
          file_path: null,
          original_name: null,
          mime_type: null,
          submitted_at: null,
        }),
      ),
    );
  }

  private weekRanges(start: string, end: string) {
    const result: Array<{ start: string; end: string }> = [];
    let cursor = new Date(`${start}T12:00:00Z`);
    const final = new Date(`${end}T12:00:00Z`);
    while (cursor <= final) {
      const day = cursor.getUTCDay() || 7;
      const monday = new Date(cursor);
      monday.setUTCDate(cursor.getUTCDate() - day + 1);
      const sunday = new Date(monday);
      sunday.setUTCDate(monday.getUTCDate() + 6);
      const rangeStart = cursor > monday ? cursor : monday;
      const rangeEnd = final < sunday ? final : sunday;
      result.push({
        start: rangeStart.toISOString().slice(0, 10),
        end: rangeEnd.toISOString().slice(0, 10),
      });
      cursor = new Date(rangeEnd);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return result;
  }

  private async getOwnedApprovedRequest(id: string, employeeId: string) {
    const request = await this.requests.findOne({
      where: { id, employee_id: employeeId },
    });
    if (!request)
      throw new NotFoundException('Solicitud de teletrabajo no encontrada.');
    if (request.status !== TeleworkRequestStatus.APPROVED)
      throw new BadRequestException(
        'Los informes se habilitan cuando RR. HH. aprueba la solicitud.',
      );
    return request;
  }

  private async saveReportFile(
    report: TeleworkReport,
    dto: UploadTeleworkReportDto,
  ) {
    const file = this.validateFile(dto.base64);
    if (report.file_path) this.storage.deleteFile(report.file_path);
    report.file_path = this.storage.saveBase64File(
      dto.base64,
      'telework/reports',
      `${report.id}-${randomUUID()}.${file.extension}`,
    );
    report.mime_type = file.mimeType;
    report.original_name = dto.original_name;
    report.subject = dto.subject.trim();
    report.submitted_at = new Date();
    await this.reports.save(report);
  }

  private async findUploadLink(token: string) {
    const link = await this.uploadLinks.findOne({
      where: { token_hash: this.hashToken(token) },
      relations: { report: { request: { employee: true } } },
    });
    if (!link) throw new NotFoundException('Enlace de carga inválido.');
    return link;
  }

  private validateFile(base64: string) {
    const match = base64.match(
      /^data:(application\/pdf|image\/(?:jpeg|jpg|png|webp));base64,(.+)$/,
    );
    if (!match)
      throw new BadRequestException(
        'Solo se permiten PDF o imágenes JPG, PNG y WebP.',
      );
    if (Buffer.byteLength(match[2], 'base64') > 10 * 1024 * 1024)
      throw new BadRequestException('El archivo no puede superar los 10 MB.');
    const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const extension =
      mimeType === 'application/pdf' ? 'pdf' : mimeType.split('/')[1];
    return { mimeType, extension };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
  private employeeName(employee: Employee) {
    return [
      employee.firstName,
      employee.middleName,
      employee.lastName,
      employee.secondLastName,
    ]
      .filter(Boolean)
      .join(' ');
  }

  private async assertModulePermission(userId: string, requireWrite: boolean) {
    const rows = await this.dataSource.query(
      `SELECT LOWER(COALESCE(system_role.code, permission.rol)) AS role
         FROM roles_user permission
         INNER JOIN components component ON component.components_id = permission.component_id
         LEFT JOIN system_roles system_role ON system_role.id = permission.system_role_id
        WHERE permission.user_id::text = $1::text
          AND LOWER(component.description) = 'teletrabajo'
          AND component.visible = true
        LIMIT 1`,
      [String(userId || '')],
    );
    const role = String(rows[0]?.role || '').toLowerCase();
    if (!role)
      throw new ForbiddenException(
        'No tienes acceso al módulo de teletrabajo.',
      );
    if (requireWrite && !['admin', 'ingreso'].includes(role))
      throw new ForbiddenException(
        'Tu permiso de teletrabajo es únicamente de consulta.',
      );
  }
}
