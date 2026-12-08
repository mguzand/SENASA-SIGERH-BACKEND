import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';

import { EmployeeExitPermit } from './entities/employee-exit-permit.entity';

import { CreateEmployeeExitPermitDto } from './dto/create-employee-exit-permit.dto';
import { ListHrExitPermitsDto } from './dto/list-hr-exit-permits.dto';
import { ReviewEmployeeExitPermitDto } from './dto/review-employee-exit-permit.dto';

import { ApprovalRoutingService } from '../area-manager/approval-routing.service';
import { AreaManagerService } from '../area-manager/area-manager.service';
import { AreaManagerRole } from '../area-manager/interfaces/area-manager-role.enum';
import { ExitPermitStage } from './enums/exit-permit-stage.enum';
import { ExitPermitStatus } from './enums/exit-permit-status.enum';
import { Employee } from '../employees/entities/employee.entity';
import { sendRequestNotification } from '../../common/helpers/send-email.helper';
import { StorageService } from '../../common/services/storage.service';
import { RegionalManagerService } from '../area-manager/regional-manager.service';
import { PrinterService } from '../../common/printer/printer.service';
import { buildEmployeeExitPermitReport } from './reports/employee-exit-permit.report';
import { PushNotificationsService } from '../push-notifications/push-notifications.service';
import { ExitPermitReceptionReview } from './entities/exit-permit-reception-review.entity';
import { ListReceptionExitPermitsDto } from './dto/list-reception-exit-permits.dto';
import { WatchesService } from '../watches/watches.service';
import { ExitPermitRetroactiveAuthorization } from './entities/exit-permit-retroactive-authorization.entity';
import { AuthorizeRetroactiveExitPermitDto } from './dto/authorize-retroactive-exit-permit.dto';

@Injectable()
export class EmployeeExitPermitsService {
  constructor(
    @InjectRepository(EmployeeExitPermit)
    private readonly exitPermitRepository: Repository<EmployeeExitPermit>,

    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,

    @InjectRepository(ExitPermitReceptionReview)
    private readonly receptionReviewRepository: Repository<ExitPermitReceptionReview>,

    @InjectRepository(ExitPermitRetroactiveAuthorization)
    private readonly retroactiveAuthorizationRepository: Repository<ExitPermitRetroactiveAuthorization>,

    private readonly areaManagersService: AreaManagerService,
    private readonly approvalRoutingService: ApprovalRoutingService,
    private readonly storageService: StorageService,
    private readonly regionalManagerService: RegionalManagerService,
    private readonly printerService: PrinterService,
    private readonly pushNotifications: PushNotificationsService,
    private readonly watchesService: WatchesService,
  ) {}

  async findReceptionInbox(
    params: ListReceptionExitPermitsDto,
    currentEmployeeId: string,
  ) {
    await this.assertReceptionAccess(currentEmployeeId);
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 8, 1), 50);
    const query = this.exitPermitRepository
      .createQueryBuilder('permit')
      .leftJoinAndSelect('permit.employee', 'employee')
      .leftJoinAndSelect('permit.area', 'area')
      .innerJoin(
        'employee.regional',
        'regional',
        'regional.is_main_office = true',
      )
      .leftJoinAndSelect('permit.receptionReview', 'receptionReview')
      .leftJoinAndSelect('receptionReview.reviewedBy', 'receptionReviewer');

    if (params.search?.trim()) {
      const search = `%${params.search.trim().toLowerCase()}%`;
      query.andWhere(
        new Brackets((qb) =>
          qb
            .where('LOWER(permit.description) LIKE :search', { search })
            .orWhere('LOWER(employee.firstName) LIKE :search', { search })
            .orWhere('LOWER(employee.lastName) LIKE :search', { search })
            .orWhere(
              "LOWER(COALESCE(employee.biometric_id, '')) LIKE :search",
              { search },
            )
            .orWhere("LOWER(COALESCE(area.name, '')) LIKE :search", { search }),
        ),
      );
    }
    if (params.status && params.status !== 'all')
      query.andWhere('permit.status = :status', { status: params.status });
    if (params.reception === 'reviewed')
      query.andWhere('receptionReview.id IS NOT NULL');
    if (params.reception === 'pending')
      query.andWhere('receptionReview.id IS NULL');
    query
      .orderBy('permit.exit_date', 'DESC')
      .addOrderBy('permit.exit_time', 'DESC');
    const [permits, total] = await query
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      data: permits.map((permit: any) => this.mapReceptionPermit(permit)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async reviewByReception(
    id: string,
    observation: string | undefined,
    currentEmployeeId: string,
  ) {
    await this.assertReceptionAccess(currentEmployeeId);
    const permit = await this.exitPermitRepository
      .createQueryBuilder('permit')
      .innerJoin('permit.employee', 'employee')
      .innerJoin(
        'employee.regional',
        'regional',
        'regional.is_main_office = true',
      )
      .where('permit.id = :id', { id })
      .getOne();
    if (!permit)
      throw new NotFoundException(
        'Pase de salida no encontrado en la regional principal.',
      );
    let review = await this.receptionReviewRepository.findOneBy({
      exitPermitId: id,
    });
    if (!review)
      review = this.receptionReviewRepository.create({ exitPermitId: id });
    review.reviewedByEmployeeId = currentEmployeeId;
    review.observation = observation?.trim() || null;
    review.reviewedAt = new Date();
    await this.receptionReviewRepository.save(review);
    return {
      id,
      reviewedByReception: true,
      observation: review.observation,
      reviewedAt: review.reviewedAt,
    };
  }

  private async assertReceptionAccess(employeeId: string) {
    if (!employeeId)
      throw new ForbiddenException('No fue posible identificar al empleado.');
    const employee = await this.employeeRepository.findOne({
      where: { id: employeeId },
      relations: { user: { rolUser: { components: true } } },
    });
    const normalize = (value: unknown) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase();
    const allowed = employee?.user?.rolUser?.some(
      (permission) =>
        permission.components?.visible &&
        normalize(permission.components.description) === 'recepcion',
    );
    if (!allowed)
      throw new ForbiddenException(
        'No tiene permiso para acceder al módulo de Recepción.',
      );
  }

  private mapReceptionPermit(permit: any) {
    const review = permit.receptionReview;
    const reviewer = review?.reviewedBy;
    const holder =
      permit.status !== ExitPermitStatus.PENDING
        ? 'Finalizado'
        : permit.stage === ExitPermitStage.BOSS_REVIEW
          ? 'Jefatura'
          : permit.liaison_review_required &&
              permit.liaison_status === ExitPermitStatus.PENDING
            ? 'Enlace de RR. HH.'
            : 'Recursos Humanos';
    return {
      id: permit.id,
      employeeName: [
        permit.employee?.firstName,
        permit.employee?.middleName,
        permit.employee?.lastName,
        permit.employee?.secondLastName,
      ]
        .filter(Boolean)
        .join(' '),
      employeeCode: permit.employee?.biometric_id
        ? `EMP-${String(permit.employee.biometric_id).padStart(4, '0')}`
        : 'Sin código',
      areaName: permit.area?.name || 'Sin área',
      exitDate: permit.exit_date,
      endDate: permit.end_date || permit.exit_date,
      exitTime: permit.exit_time,
      returnTime: permit.return_time,
      withoutReturn: permit.without_return,
      permitType: permit.permit_type,
      description: permit.description,
      status: permit.status,
      stage: permit.stage,
      currentHolder: holder,
      reviewedByReception: Boolean(review),
      receptionObservation: review?.observation || null,
      receptionReviewedAt: review?.reviewedAt || null,
      receptionReviewerName: reviewer
        ? [
            reviewer.firstName,
            reviewer.middleName,
            reviewer.lastName,
            reviewer.secondLastName,
          ]
            .filter(Boolean)
            .join(' ')
        : null,
    };
  }

  async generatePdf(id: string, currentEmployeeId: string) {
    const permit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: {
        employee: true,
        area: true,
        boss_employee: true,
        hr_employee: true,
      },
    });

    if (!permit)
      throw new NotFoundException('Solicitud de salida no encontrada');
    if (!currentEmployeeId)
      throw new ForbiddenException('No fue posible identificar al usuario');

    return {
      pdf: this.printerService.createPdf(buildEmployeeExitPermitReport(permit)),
      fileName: `pase-salida-${permit.id.slice(0, 8)}.pdf`,
    };
  }

  async findHrInbox(params: ListHrExitPermitsDto, currentEmployeeId: string) {
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 6, 1), 24);
    const status = params.status || 'pending';

    const query = this.exitPermitRepository
      .createQueryBuilder('permit')
      .leftJoinAndSelect('permit.employee', 'employee')
      .leftJoinAndSelect('permit.area', 'area')
      .leftJoinAndSelect(
        'employee.jobRecords',
        'jobRecord',
        'LOWER(jobRecord.status) = :jobRecordStatus',
        { jobRecordStatus: 'active' },
      )
      .leftJoinAndSelect('jobRecord.position', 'jobRecordPosition')
      .leftJoinAndSelect(
        'jobRecord.functionalPosition',
        'jobRecordFunctionalPosition',
      )
      .where('permit.boss_status = :bossApproved', {
        bossApproved: ExitPermitStatus.APPROVED,
      })
      .andWhere(
        '(permit.liaison_review_required = false OR permit.liaison_status = :liaisonApproved OR permit.status <> :liaisonPending)',
        {
          liaisonApproved: ExitPermitStatus.APPROVED,
          liaisonPending: ExitPermitStatus.PENDING,
        },
      );

    if (params.search?.trim()) {
      const search = `%${params.search.trim().toLowerCase()}%`;

      query.andWhere(
        new Brackets((qb) => {
          qb.where('LOWER(permit.description) LIKE :search', { search });
          qb.orWhere('LOWER(employee.firstName) LIKE :search', { search });
          qb.orWhere("LOWER(COALESCE(employee.middleName, '')) LIKE :search", {
            search,
          });
          qb.orWhere('LOWER(employee.lastName) LIKE :search', { search });
          qb.orWhere(
            "LOWER(COALESCE(employee.secondLastName, '')) LIKE :search",
            { search },
          );
          qb.orWhere("LOWER(COALESCE(employee.dni, '')) LIKE :search", {
            search,
          });
          qb.orWhere(
            "LOWER(COALESCE(employee.biometric_id, '')) LIKE :search",
            { search },
          );
          qb.orWhere("LOWER(COALESCE(area.name, '')) LIKE :search", { search });
          qb.orWhere(
            `LOWER(
              CONCAT(
                employee.firstName, ' ',
                COALESCE(employee.middleName, ''), ' ',
                employee.lastName, ' ',
                COALESCE(employee.secondLastName, '')
              )
            ) LIKE :search`,
            { search },
          );
        }),
      );
    }

    this.applyHrStatusFilter(query, status);

    query
      .addSelect(
        `CASE
          WHEN permit.hr_status = '${ExitPermitStatus.PENDING}' THEN 0
          WHEN permit.hr_status = '${ExitPermitStatus.APPROVED}' THEN 1
          ELSE 2
        END`,
        'hr_status_order',
      )
      .orderBy('hr_status_order', 'ASC')
      .addOrderBy('permit.exit_date', 'DESC')
      .addOrderBy('permit.exit_time', 'DESC')
      .addOrderBy('permit.created_at', 'DESC');

    const [permits, total] = await query
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const statsBaseQuery = this.exitPermitRepository
      .createQueryBuilder('permit')
      .where('permit.boss_status = :bossApproved', {
        bossApproved: ExitPermitStatus.APPROVED,
      })
      .andWhere(
        '(permit.liaison_review_required = false OR permit.liaison_status = :liaisonApproved OR permit.status <> :liaisonPending)',
        {
          liaisonApproved: ExitPermitStatus.APPROVED,
          liaisonPending: ExitPermitStatus.PENDING,
        },
      );

    const [pending, approved, rejected] = await Promise.all([
      this.applyHrStatusFilter(statsBaseQuery.clone(), 'pending').getCount(),
      this.applyHrStatusFilter(statsBaseQuery.clone(), 'approved').getCount(),
      this.applyHrStatusFilter(statsBaseQuery.clone(), 'rejected').getCount(),
    ]);

    return {
      data: permits.map((permit) => {
        const employee = permit.employee;
        const currentRecord = employee?.jobRecords?.find(
          (record) => String(record.status || '').toLowerCase() === 'active',
        );
        const fullName = [
          employee?.firstName,
          employee?.middleName,
          employee?.lastName,
          employee?.secondLastName,
        ]
          .filter(Boolean)
          .join(' ');
        const reviewedAt = permit.hr_reviewed_at || permit.updated_at || null;

        return {
          id: permit.id,
          employeeId: employee?.id || null,
          employeeCode: employee?.biometric_id
            ? `EMP-${String(employee.biometric_id).padStart(4, '0')}`
            : employee?.id
              ? `EMP-${employee.id.slice(0, 4).toUpperCase()}`
              : 'EMP-0000',
          employeeName: fullName || 'Empleado sin nombre',
          employeeInitials:
            `${employee?.firstName?.[0] || ''}${employee?.lastName?.[0] || ''}`
              .toUpperCase()
              .trim(),
          departmentName:
            currentRecord?.area?.name ||
            permit.area?.name ||
            'Sin área asignada',
          status:
            permit.status === ExitPermitStatus.CANCELLED
              ? ExitPermitStatus.CANCELLED
              : permit.hr_status,
          stage: permit.stage,
          exitDate: permit.exit_date,
          endDate: permit.end_date,
          exitTime: permit.exit_time,
          returnTime: permit.return_time,
          withoutReturn: permit.without_return,
          description: permit.description,
          resolvedAt: reviewedAt,
          typeLabel: permit.permit_type || 'Personal',
          durationMinutes: this.getDurationInMinutes(
            permit.exit_time,
            permit.return_time,
          ),
          personalDuration: permit.personal_duration,
          hasSupport: Boolean(permit.support_file_path),
          documentsComplete:
            this.isPersonalPermit(permit.permit_type) ||
            Boolean(permit.support_file_path),
          cancelledAt: permit.cancelled_at,
          cancellationReason: permit.cancellation_reason,
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      stats: {
        pending,
        approved,
        rejected,
        total: pending + approved + rejected,
      },
    };
  }

  async findBossInbox(params: ListHrExitPermitsDto, currentEmployeeId: string) {
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 6, 1), 24);
    const status = params.status || 'pending';

    const query = this.exitPermitRepository
      .createQueryBuilder('permit')
      .leftJoinAndSelect('permit.employee', 'employee')
      .leftJoinAndSelect('permit.area', 'area')
      .leftJoinAndSelect(
        'employee.jobRecords',
        'jobRecord',
        'LOWER(jobRecord.status) = :jobRecordStatus',
        { jobRecordStatus: 'active' },
      )
      .leftJoinAndSelect('jobRecord.position', 'jobRecordPosition')
      .leftJoinAndSelect(
        'jobRecord.functionalPosition',
        'jobRecordFunctionalPosition',
      );

    this.applyBossOwnershipFilter(query, currentEmployeeId);

    if (params.search?.trim()) {
      const search = `%${params.search.trim().toLowerCase()}%`;

      query.andWhere(
        new Brackets((qb) => {
          qb.where('LOWER(permit.description) LIKE :search', { search });
          qb.orWhere("LOWER(COALESCE(permit.permit_type, '')) LIKE :search", {
            search,
          });
          qb.orWhere('LOWER(employee.firstName) LIKE :search', { search });
          qb.orWhere("LOWER(COALESCE(employee.middleName, '')) LIKE :search", {
            search,
          });
          qb.orWhere('LOWER(employee.lastName) LIKE :search', { search });
          qb.orWhere(
            "LOWER(COALESCE(employee.secondLastName, '')) LIKE :search",
            { search },
          );
          qb.orWhere(
            "LOWER(COALESCE(employee.biometric_id, '')) LIKE :search",
            { search },
          );
          qb.orWhere("LOWER(COALESCE(area.name, '')) LIKE :search", { search });
          qb.orWhere(
            `LOWER(
              CONCAT(
                employee.firstName, ' ',
                COALESCE(employee.middleName, ''), ' ',
                employee.lastName, ' ',
                COALESCE(employee.secondLastName, '')
              )
            ) LIKE :search`,
            { search },
          );
        }),
      );
    }

    this.applyBossStatusFilter(query, status);

    query
      .addSelect(
        `CASE
          WHEN permit.boss_status = '${ExitPermitStatus.PENDING}' THEN 0
          WHEN permit.boss_status = '${ExitPermitStatus.APPROVED}' THEN 1
          ELSE 2
        END`,
        'boss_status_order',
      )
      .orderBy('boss_status_order', 'ASC')
      .addOrderBy('permit.exit_date', 'DESC')
      .addOrderBy('permit.exit_time', 'DESC')
      .addOrderBy('permit.created_at', 'DESC');

    const [permits, total] = await query
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const statsBaseQuery =
      this.exitPermitRepository.createQueryBuilder('permit');

    this.applyBossOwnershipFilter(statsBaseQuery, currentEmployeeId);

    const [pending, approved, rejected] = await Promise.all([
      this.applyBossStatusFilter(statsBaseQuery.clone(), 'pending').getCount(),
      this.applyBossStatusFilter(statsBaseQuery.clone(), 'approved').getCount(),
      this.applyBossStatusFilter(statsBaseQuery.clone(), 'rejected').getCount(),
    ]);

    return {
      data: permits.map((permit) =>
        this.mapExitPermitInboxItem(permit, 'boss'),
      ),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      stats: {
        pending,
        approved,
        rejected,
        total: pending + approved + rejected,
      },
    };
  }

  async findMine(currentEmployeeId: string) {
    const permits = await this.exitPermitRepository.find({
      where: { employee_id: currentEmployeeId },
      order: { created_at: 'DESC' },
    });
    return permits.map((permit) => ({
      id: permit.id,
      permitType: permit.permit_type,
      exitDate: permit.exit_date,
      endDate: permit.end_date || permit.exit_date,
      exitTime: permit.exit_time,
      returnTime: permit.return_time,
      withoutReturn: permit.without_return,
      description: permit.description,
      stage: permit.stage,
      status: permit.status,
      bossStatus: permit.boss_status,
      hrStatus: permit.hr_status,
      hasSupport: Boolean(permit.support_file_path),
      documentsComplete:
        this.isPersonalPermit(permit.permit_type) ||
        Boolean(permit.support_file_path),
      canCompleteDocuments: permit.stage !== ExitPermitStage.COMPLETED,
      createdAt: permit.created_at,
    }));
  }

  async findBossDetail(id: string, currentEmployeeId: string) {
    const permit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: {
        employee: {
          jobRecords: { area: true, position: true, functionalPosition: true },
        },
        area: true,
      },
    });
    if (!permit) {
      throw new NotFoundException('Solicitud de salida no encontrada');
    }

    const ownsAssignedRequest = permit.boss_employee_id === currentEmployeeId;
    if (!ownsAssignedRequest) {
      throw new ForbiddenException(
        'No tienes permiso para consultar esta solicitud',
      );
    }

    return this.mapExitPermitInboxItem(permit, 'boss');
  }

  async create(dto: CreateEmployeeExitPermitDto) {
    const minimumRequestDate = this.minimumRetroactiveDate();
    const endDate = dto.end_date || dto.exit_date;
    let retroactiveAuthorization: ExitPermitRetroactiveAuthorization | null =
      null;
    if (dto.exit_date < minimumRequestDate) {
      if (dto.use_retroactive_authorization === false) {
        throw new BadRequestException(
          'Seleccionaste no usar la autorización de RR. HH.; elige una fecha dentro de los últimos 10 días.',
        );
      }
      retroactiveAuthorization = await this.findUsableRetroactiveAuthorization(
        dto.employee_id,
        dto.exit_date,
      );
      if (!retroactiveAuthorization) {
        throw new BadRequestException(
          'Los pases de salida solo pueden solicitarse hasta 10 días calendario hacia atrás, salvo autorización previa de RR. HH.',
        );
      }
    }
    const approval = await this.approvalRoutingService.resolve(
      dto.employee_id,
      dto.area_id,
      true,
    );

    if (dto.without_return && dto.return_time) {
      throw new BadRequestException(
        'Si la salida es sin retorno, no debe enviar hora de retorno',
      );
    }

    if (!dto.without_return && !dto.return_time) {
      throw new BadRequestException(
        'Debe enviar hora de retorno o marcar la salida como sin retorno',
      );
    }

    const isPersonal = this.isPersonalPermit(dto.permit_type);
    const isCompensatory = this.isCompensatoryPermit(dto.permit_type);
    const isDisability = this.isDisabilityPermit(dto.permit_type);
    const isTherapy = this.isTherapyPermit(dto.permit_type);
    const isStudy = this.isStudyPermit(dto.permit_type);
    if ((isDisability || isTherapy || isStudy) && !dto.base64FileFoto) {
      throw new BadRequestException(
        'Debe adjuntar el documento de respaldo en PDF o imagen',
      );
    }
    if (endDate < dto.exit_date) {
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha de salida',
      );
    }
    if (isPersonal && endDate !== dto.exit_date) {
      throw new BadRequestException(
        'Los pases personales solo pueden solicitarse para un día',
      );
    }
    if (isCompensatory) {
      if (endDate !== dto.exit_date) {
        throw new BadRequestException(
          'Las horas compensatorias solo pueden solicitarse para un día',
        );
      }
      if (dto.without_return || !dto.return_time) {
        throw new BadRequestException(
          'Debe indicar la hora inicial y final de las horas compensatorias',
        );
      }
      if (!dto.base64FileFoto) {
        throw new BadRequestException(
          'Debe adjuntar la nota de respaldo en PDF o imagen',
        );
      }
      await this.validateCompensatoryBalance(
        dto.employee_id,
        dto.exit_date,
        dto.exit_time,
        dto.return_time,
      );
    }
    if (isStudy) {
      if (!dto.end_date || endDate <= dto.exit_date) {
        throw new BadRequestException(
          'El permiso de estudio debe indicar una fecha final posterior a la fecha inicial',
        );
      }
      if (dto.without_return || !dto.return_time) {
        throw new BadRequestException(
          'El permiso de estudio debe indicar hora de salida y retorno',
        );
      }
      const studySchedule = await this.getEmployeeSchedule(dto.employee_id);
      if (!studySchedule.startTime || !studySchedule.endTime) {
        throw new BadRequestException(
          'El empleado no tiene un horario asignado para validar el permiso de estudio',
        );
      }
      const scheduleStart = this.timeToMinutes(studySchedule.startTime);
      const scheduleEnd = this.timeToMinutes(studySchedule.endTime);
      const requestedStart = this.timeToMinutes(dto.exit_time);
      const requestedEnd = this.timeToMinutes(dto.return_time);
      const validStudySchedule =
        (requestedStart === scheduleStart &&
          requestedEnd === scheduleStart + 60) ||
        (requestedStart === scheduleEnd - 60 && requestedEnd === scheduleEnd);
      if (!validStudySchedule) {
        const morningEnd = this.minutesToTime(scheduleStart + 60);
        const afternoonStart = this.minutesToTime(scheduleEnd - 60);
        throw new BadRequestException(
          `El permiso de estudio debe corresponder a la primera hora (${this.minutesToTime(scheduleStart)} a ${morningEnd}) o a la última hora (${afternoonStart} a ${this.minutesToTime(scheduleEnd)}) del horario del empleado.`,
        );
      }
    }
    if (isTherapy && (!dto.end_date || endDate <= dto.exit_date)) {
      throw new BadRequestException(
        'El permiso de terapia debe indicar una fecha final posterior a la fecha inicial',
      );
    }
    const employeeSchedule = isPersonal
      ? await this.getEmployeeSchedule(dto.employee_id)
      : undefined;
    const personalDuration = isPersonal
      ? dto.personal_duration ||
        this.classifyPersonalPermit(
          dto.exit_time,
          dto.return_time,
          Boolean(dto.without_return),
          employeeSchedule,
        )
      : null;
    if (isPersonal) {
      this.validatePersonalDurationSelection(
        personalDuration!,
        dto.exit_time,
        dto.return_time,
        Boolean(dto.without_return),
        employeeSchedule,
      );
      await this.validatePersonalMonthlyQuota(
        dto.employee_id,
        dto.exit_date,
        personalDuration!,
        employeeSchedule,
      );
    }

    const supportMimeType = this.validateSupportImage(dto.base64FileFoto);

    const exitPermit = this.exitPermitRepository.create({
      employee_id: dto.employee_id,
      // The JWT/app may contain an old department after a job transfer. Always
      // persist the authoritative area from the active job record resolution.
      area_id: approval.areaId,
      regional_id: approval.regionalId,
      approval_scope: approval.scope,
      description: dto.description,
      permit_type: dto.permit_type,
      exit_date: dto.exit_date as any,
      end_date: endDate as any,
      exit_time: dto.exit_time,
      return_time: dto.without_return ? null : dto.return_time,
      without_return: dto.without_return ?? false,
      personal_duration: personalDuration,
      support_file_path: null,
      support_mime_type: null,

      stage: ExitPermitStage.BOSS_REVIEW,
      status: ExitPermitStatus.PENDING,

      boss_employee_id: approval.employeeId,
      boss_status: ExitPermitStatus.PENDING,
      hr_status: ExitPermitStatus.PENDING,
    });

    const savedPermit = await this.exitPermitRepository.save(exitPermit);
    if (retroactiveAuthorization) {
      retroactiveAuthorization.isActive = false;
      await this.retroactiveAuthorizationRepository.save(
        retroactiveAuthorization,
      );
    }
    if (dto.base64FileFoto) {
      const extension =
        supportMimeType === 'application/pdf'
          ? 'pdf'
          : supportMimeType === 'image/png'
            ? 'png'
            : supportMimeType === 'image/webp'
              ? 'webp'
              : 'jpg';
      savedPermit.support_file_path = this.storageService.saveBase64File(
        dto.base64FileFoto,
        `exit-permits/${savedPermit.id}`,
        `support.${extension}`,
      );
      savedPermit.support_mime_type = supportMimeType;
      await this.exitPermitRepository.save(savedPermit);
    }
    const requester = await this.employeeRepository.findOneBy({
      id: dto.employee_id,
    });

    await sendRequestNotification(
      approval.employee.email,
      `Nuevo pase de salida de ${this.employeeName(requester)}`,
      this.employeeName(approval.employee),
      'Tiene un pase de salida pendiente de revisión.',
      [
        `Empleado: ${this.employeeName(requester)}`,
        `Fecha: ${dto.exit_date}`,
        `Hora: ${dto.exit_time}`,
        `Motivo: ${dto.description}`,
      ],
      'https://sigerh.senasa.gob.hn/exit-permit-requests/pending',
    );
    await this.pushNotifications.sendToEmployee(
      approval.employeeId,
      'Nuevo pase de salida',
      `${this.employeeName(requester)} envió un pase pendiente de revisión.`,
      `/exit-permit-detail/${savedPermit.id}/approved`,
    );

    return savedPermit;
  }

  async authorizeRetroactive(
    dto: AuthorizeRetroactiveExitPermitDto,
    currentEmployeeId: string,
  ) {
    if (!currentEmployeeId)
      throw new ForbiddenException(
        'No fue posible identificar al usuario de RR. HH.',
      );
    if (dto.endDate < dto.startDate)
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha inicial.',
      );
    const employee = await this.employeeRepository.findOne({
      where: { id: dto.employeeId },
    });
    if (!employee) throw new NotFoundException('Empleado no encontrado.');
    return this.retroactiveAuthorizationRepository.save(
      this.retroactiveAuthorizationRepository.create({
        employeeId: dto.employeeId,
        authorizedByEmployeeId: currentEmployeeId,
        startDate: dto.startDate,
        endDate: dto.endDate,
        isActive: true,
      }),
    );
  }

  async findRetroactiveAuthorizations(employeeId: string) {
    if (!employeeId)
      throw new ForbiddenException('No fue posible identificar al empleado.');
    const ranges = await this.retroactiveAuthorizationRepository.find({
      where: { employeeId, isActive: true },
      order: { startDate: 'ASC' },
    });
    return {
      normalMinimumDate: this.minimumRetroactiveDate(),
      ranges: ranges.map((item) => ({
        id: item.id,
        startDate: item.startDate,
        endDate: item.endDate,
      })),
    };
  }

  async findHrRetroactiveAuthorizations(params: ListHrExitPermitsDto) {
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 8, 1), 50);
    const query = this.retroactiveAuthorizationRepository
      .createQueryBuilder('authorization')
      .leftJoinAndSelect('authorization.employee', 'employee')
      .leftJoinAndSelect('authorization.authorizedByEmployee', 'authorizedBy');

    if (params.search?.trim()) {
      const search = `%${params.search.trim().toLowerCase()}%`;
      query.andWhere(
        new Brackets((qb) =>
          qb
            .where('LOWER(employee.firstName) LIKE :search', { search })
            .orWhere('LOWER(employee.lastName) LIKE :search', { search })
            .orWhere("LOWER(COALESCE(employee.middleName, '')) LIKE :search", {
              search,
            })
            .orWhere(
              "LOWER(COALESCE(employee.secondLastName, '')) LIKE :search",
              { search },
            )
            .orWhere("LOWER(COALESCE(employee.dni, '')) LIKE :search", {
              search,
            })
            .orWhere(
              "LOWER(COALESCE(employee.biometric_id, '')) LIKE :search",
              { search },
            ),
        ),
      );
    }

    const [records, total] = await query
      .orderBy('authorization.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      data: records.map((item) => ({
        id: item.id,
        employeeId: item.employeeId,
        employeeName: this.employeeName(item.employee),
        employeeCode: item.employee?.biometric_id
          ? `EMP-${String(item.employee.biometric_id).padStart(4, '0')}`
          : `EMP-${item.employeeId.slice(0, 4).toUpperCase()}`,
        startDate: item.startDate,
        endDate: item.endDate,
        authorizedByName: this.employeeName(item.authorizedByEmployee),
        createdAt: item.createdAt,
        isActive: item.isActive,
      })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  private async findUsableRetroactiveAuthorization(
    employeeId: string,
    requestedStartDate: string,
  ) {
    return this.retroactiveAuthorizationRepository
      .createQueryBuilder('authorization')
      .where('authorization.employee_id = :employeeId', { employeeId })
      .andWhere('authorization.is_active = true')
      .andWhere('authorization.start_date <= :requestedStartDate', {
        requestedStartDate,
      })
      .andWhere('authorization.end_date >= :requestedStartDate', {
        requestedStartDate,
      })
      .orderBy('authorization.created_at', 'DESC')
      .getOne();
  }

  private classifyPersonalPermit(
    exitTime: string,
    returnTime?: string,
    withoutReturn = false,
    schedule?: { startTime?: string; endTime?: string },
  ): 'HALF' | 'FULL' {
    const effectiveReturnTime = withoutReturn ? schedule?.endTime : returnTime;
    if (!effectiveReturnTime) return 'FULL';
    const exitMinutes = this.timeToMinutes(exitTime);
    const returnMinutes = this.timeToMinutes(effectiveReturnTime);
    if (returnMinutes <= exitMinutes)
      throw new BadRequestException(
        'La hora de retorno debe ser mayor a la hora de salida',
      );
    const duration = returnMinutes - exitMinutes;
    const intermediateMinutes = this.getScheduleIntermediateMinutes(schedule);
    const staysBeforeIntermediate = returnMinutes <= intermediateMinutes;
    const staysAfterIntermediate = exitMinutes >= intermediateMinutes;
    return duration <= 4 * 60 &&
      (staysBeforeIntermediate || staysAfterIntermediate)
      ? 'HALF'
      : 'FULL';
  }

  private validatePersonalDurationSelection(
    requested: 'HALF' | 'FULL',
    exitTime: string,
    returnTime: string | undefined,
    withoutReturn: boolean,
    schedule?: { startTime?: string; endTime?: string },
  ) {
    if (requested !== 'HALF') return;

    const effectiveReturnTime = withoutReturn ? schedule?.endTime : returnTime;
    if (!effectiveReturnTime) {
      throw new BadRequestException(
        'No se pudo determinar el final del horario para validar el medio día',
      );
    }

    const exitMinutes = this.timeToMinutes(exitTime);
    const returnMinutes = this.timeToMinutes(effectiveReturnTime);
    if (returnMinutes <= exitMinutes) {
      throw new BadRequestException(
        'La hora de retorno debe ser mayor a la hora de salida',
      );
    }

    const duration = returnMinutes - exitMinutes;
    const intermediate = this.getScheduleIntermediateMinutes(schedule);
    const intermediateLabel = this.minutesToTime(intermediate);
    if (exitMinutes < intermediate && returnMinutes > intermediate) {
      throw new BadRequestException(
        `El medio día no puede cruzar la hora intermedia (${intermediateLabel}). Seleccione una hora final igual o anterior, o una hora inicial igual o posterior.`,
      );
    }
    if (duration > 4 * 60) {
      throw new BadRequestException(
        `Un medio día no puede superar 4 horas. Ajuste el horario tomando como referencia la hora intermedia (${intermediateLabel}).`,
      );
    }
  }

  private getScheduleIntermediateMinutes(schedule?: {
    startTime?: string;
    endTime?: string;
  }) {
    if (!schedule?.startTime || !schedule.endTime) return 12 * 60;
    const startMinutes = this.timeToMinutes(schedule.startTime);
    const endMinutes = this.timeToMinutes(schedule.endTime);
    if (endMinutes <= startMinutes) return 12 * 60;

    return Math.floor((startMinutes + endMinutes) / 2);
  }

  private minutesToTime(minutes: number) {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  async getPersonalMonthlyQuota(employeeId: string, requestedDate?: string) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '')
      ? requestedDate!
      : new Date().toISOString().slice(0, 10);
    const schedule = await this.getEmployeeSchedule(employeeId);
    const records = await this.getCountablePersonalPermits(employeeId, date);
    const entries = records.map((permit) => ({
      id: permit.id,
      date: String(permit.exit_date),
      duration:
        permit.personal_duration ||
        this.classifyPersonalPermit(
          permit.exit_time,
          permit.return_time ?? undefined,
          permit.without_return,
          schedule,
        ),
      status: permit.status,
    }));
    const halfDays = entries.filter(
      (entry) => entry.duration === 'HALF',
    ).length;
    const hasFullDay = entries.some((entry) => entry.duration === 'FULL');
    const dates = entries.map((entry) => entry.date).join(', ');
    const message = hasFullDay
      ? `Ya tienes un día completo solicitado este mes${dates ? ` (${dates})` : ''}.`
      : halfDays === 2
        ? `Ya tienes dos medios días solicitados este mes${dates ? ` (${dates})` : ''}.`
        : halfDays === 1
          ? `Ya tienes un medio día solicitado este mes${dates ? ` (${dates})` : ''}.`
          : 'Aún no has utilizado pases personales este mes.';

    return {
      month: date.slice(0, 7),
      scheduleStart: schedule.startTime || null,
      scheduleEnd: schedule.endTime || null,
      intermediateTime: this.minutesToTime(
        this.getScheduleIntermediateMinutes(schedule),
      ),
      halfDays,
      hasFullDay,
      canRequestHalf: !hasFullDay && halfDays < 2,
      canRequestFull: !hasFullDay && halfDays === 0,
      message,
      entries,
    };
  }

  private async getCountablePersonalPermits(
    employeeId: string,
    exitDate: string,
  ) {
    const monthStart = `${exitDate.slice(0, 7)}-01`;
    const date = new Date(`${monthStart}T12:00:00`);
    date.setMonth(date.getMonth() + 1);
    const nextMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
    const records = await this.exitPermitRepository
      .createQueryBuilder('permit')
      .where('permit.employee_id = :employeeId', { employeeId })
      .andWhere('LOWER(TRIM(permit.permit_type)) = :personalType', {
        personalType: 'personal',
      })
      .andWhere('permit.exit_date >= :monthStart', { monthStart })
      .andWhere('permit.exit_date < :nextMonth', { nextMonth })
      .getMany();
    const rejectedValues = new Set([
      ExitPermitStatus.REJECTED,
      'cancelled',
      'canceled',
      'cancelado',
      'denied',
    ]);
    return records.filter(
      (permit) =>
        ![
          permit.status,
          permit.boss_status,
          permit.hr_status,
          permit.liaison_status,
        ].some((status) =>
          rejectedValues.has(String(status || '').toLowerCase()),
        ),
    );
  }

  private minimumRetroactiveDate() {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - 10);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private async validatePersonalMonthlyQuota(
    employeeId: string,
    exitDate: string,
    requested: 'HALF' | 'FULL',
    schedule?: { startTime?: string; endTime?: string },
  ) {
    const monthly = await this.getCountablePersonalPermits(
      employeeId,
      exitDate,
    );

    // Recalculate legacy rows using their actual schedule. Older versions only
    // recognized the morning window and stored afternoon half-days as FULL.
    const monthlyDurations = monthly.map(
      (permit) =>
        permit.personal_duration ||
        this.classifyPersonalPermit(
          permit.exit_time,
          permit.return_time ?? undefined,
          permit.without_return,
          schedule,
        ),
    );
    if (requested === 'FULL' && monthlyDurations.length) {
      throw new BadRequestException(
        'Ya utilizó parte del cupo personal de este mes. Solo se permite un pase completo o dos medios días.',
      );
    }
    if (
      requested === 'HALF' &&
      (monthlyDurations.some((duration) => duration !== 'HALF') ||
        monthlyDurations.filter((duration) => duration === 'HALF').length >= 2)
    ) {
      throw new BadRequestException(
        'Ya alcanzó el límite mensual de pases personales.',
      );
    }
  }

  private async getEmployeeSchedule(employeeId: string) {
    const employee = await this.employeeRepository.findOne({
      where: { id: employeeId },
      relations: { schedule: true },
    });
    if (!employee) throw new NotFoundException('Empleado no encontrado');
    return {
      startTime: employee.schedule?.startTime || undefined,
      endTime: employee.schedule?.endTime || undefined,
    };
  }

  async getCompensatoryBalance(employeeId: string, requestedDate?: string) {
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '')
      ? requestedDate!
      : new Date().toISOString().slice(0, 10);
    const targetMonthDate = new Date(`${targetDate.slice(0, 7)}-01T12:00:00`);
    const evaluationStartDate = new Date(targetMonthDate);
    evaluationStartDate.setMonth(evaluationStartDate.getMonth() - 2);
    const nextMonthDate = new Date(targetMonthDate);
    nextMonthDate.setMonth(nextMonthDate.getMonth() + 1);
    const monthStart = targetMonthDate.toISOString().slice(0, 10);
    const evaluationStart = evaluationStartDate.toISOString().slice(0, 10);
    const nextMonth = nextMonthDate.toISOString().slice(0, 10);
    const yearStart = `${targetDate.slice(0, 4)}-01-01`;
    const nextYear = `${Number(targetDate.slice(0, 4)) + 1}-01-01`;
    const queryStart =
      evaluationStart < yearStart ? evaluationStart : yearStart;
    const queryEnd = nextMonth > nextYear ? nextMonth : nextYear;
    const employee = await this.employeeRepository.findOne({
      where: { id: employeeId },
      relations: { schedule: true },
    });
    if (!employee) throw new NotFoundException('Empleado no encontrado');
    if (!employee.schedule?.endTime) {
      throw new BadRequestException('El empleado no tiene horario asignado');
    }
    if (!employee.biometric_id) {
      throw new BadRequestException(
        'El empleado no tiene identificación biométrica configurada',
      );
    }

    const evaluatedMonths = Array.from({ length: 3 }, (_, index) => {
      const date = new Date(evaluationStartDate);
      date.setMonth(date.getMonth() + index);
      return { month: date.getMonth() + 1, year: date.getFullYear() };
    });
    const monthlyMarks = await Promise.all(
      evaluatedMonths.map(({ month, year }) =>
        this.watchesService.getReporteMarcaciones({
          userid: employee.biometric_id,
          mes: month,
          anio: year,
          horaEntrada: employee.schedule!.startTime,
          horaSalida: employee.schedule!.endTime,
        }),
      ),
    );
    const marks = monthlyMarks.flat();
    const scheduledEntry = this.timeToMinutes(employee.schedule.startTime);
    const scheduledExit = this.timeToMinutes(employee.schedule.endTime);
    const earnedDays = (marks || [])
      .map((mark: any) => {
        const date = this.normalizeWatchDate(mark.Fecha);
        const isWeekend = this.isWeekendDate(date);
        const actualEntry = mark.Hora_Ingreso
          ? this.timeToMinutes(mark.Hora_Ingreso)
          : null;
        const actualExit = mark.Hora_Salida
          ? this.timeToMinutes(mark.Hora_Salida)
          : null;
        const weekendMinutes =
          isWeekend && actualEntry !== null && actualExit !== null
            ? this.calculateWeekendCompensatoryMinutes(actualEntry, actualExit)
            : 0;
        const entryMinutes =
          isWeekend || actualEntry === null
            ? 0
            : this.calculateEarlyCompensatoryMinutes(
                scheduledEntry,
                actualEntry,
              );
        const exitMinutes =
          isWeekend || actualExit === null
            ? 0
            : this.calculateCompensatoryMinutes(scheduledExit, actualExit);
        const earnedMinutes = weekendMinutes + entryMinutes + exitMinutes;
        // Each block (before entry or after exit) must independently reach two
        // hours. Once it qualifies, the complete excess of that block is credited.
        if (!earnedMinutes) return null;
        return {
          date,
          isWeekend,
          scheduledEntry: employee.schedule.startTime,
          actualEntry: mark.Hora_Ingreso || null,
          scheduledExit: employee.schedule.endTime,
          actualExit: mark.Hora_Salida || null,
          weekendMinutes,
          entryMinutes,
          exitMinutes,
          minutes: earnedMinutes,
        };
      })
      .filter(Boolean) as Array<{
      date: string;
      isWeekend: boolean;
      scheduledEntry: string;
      actualEntry: string | null;
      scheduledExit: string;
      actualExit: string | null;
      weekendMinutes: number;
      entryMinutes: number;
      exitMinutes: number;
      minutes: number;
    }>;

    const requests = await this.exitPermitRepository
      .createQueryBuilder('permit')
      .where('permit.employee_id = :employeeId', { employeeId })
      .andWhere('LOWER(TRIM(permit.permit_type)) = :type', {
        type: 'horas compensatorias',
      })
      .andWhere('permit.exit_date >= :queryStart', { queryStart })
      .andWhere('permit.exit_date < :queryEnd', { queryEnd })
      .getMany();
    const rejected = new Set([
      'rejected',
      'cancelled',
      'canceled',
      'cancelado',
      'denied',
    ]);
    const activeRequests = requests.filter(
      (permit) =>
        ![
          permit.status,
          permit.boss_status,
          permit.hr_status,
          permit.liaison_status,
        ].some((status) => rejected.has(String(status || '').toLowerCase())),
    );
    const evaluationRequests = activeRequests.filter(
      (permit) =>
        String(permit.exit_date) >= evaluationStart &&
        String(permit.exit_date) < nextMonth,
    );
    const monthlyRequests = activeRequests.filter(
      (permit) =>
        String(permit.exit_date) >= monthStart &&
        String(permit.exit_date) < nextMonth,
    );
    const yearlyRequests = activeRequests.filter(
      (permit) =>
        String(permit.exit_date) >= yearStart &&
        String(permit.exit_date) < nextYear,
    );
    const usedMinutes = evaluationRequests.reduce(
      (total, permit) =>
        total +
        (this.getDurationInMinutes(permit.exit_time, permit.return_time) || 0),
      0,
    );
    const earnedMinutes = earnedDays.reduce(
      (total, day) => total + day.minutes,
      0,
    );
    return {
      month: targetDate.slice(0, 7),
      evaluatedFrom: evaluationStart,
      evaluatedTo: nextMonth,
      evaluatedMonths,
      earnedMinutes,
      usedMinutes,
      availableMinutes: Math.max(earnedMinutes - usedMinutes, 0),
      earnedDays,
      monthlyRequestCount: monthlyRequests.length,
      monthlyRequestLimit: 2,
      yearlyRequestCount: yearlyRequests.length,
      yearlyRequestLimit: 15,
      requests: evaluationRequests.map((permit) => ({
        id: permit.id,
        date: String(permit.exit_date),
        minutes:
          this.getDurationInMinutes(permit.exit_time, permit.return_time) || 0,
        status: permit.status,
      })),
    };
  }

  private async validateCompensatoryBalance(
    employeeId: string,
    date: string,
    startTime: string,
    endTime: string,
  ) {
    const requestedMinutes = this.getDurationInMinutes(startTime, endTime) || 0;
    if (requestedMinutes <= 0) {
      throw new BadRequestException(
        'La hora final debe ser mayor a la hora inicial',
      );
    }
    const balance = await this.getCompensatoryBalance(employeeId, date);
    if (balance.monthlyRequestCount >= balance.monthlyRequestLimit) {
      throw new BadRequestException(
        'Solo puede realizar 2 solicitudes de horas compensatorias por mes.',
      );
    }
    if (balance.yearlyRequestCount >= balance.yearlyRequestLimit) {
      throw new BadRequestException(
        'Ya alcanzó el límite anual de 15 solicitudes de horas compensatorias.',
      );
    }
    if (requestedMinutes > balance.availableMinutes) {
      throw new BadRequestException(
        `Solo tiene ${this.durationLabel(balance.availableMinutes)} disponible en horas compensatorias acumuladas durante los últimos 3 meses.`,
      );
    }
  }

  private durationLabel(totalMinutes: number) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours} h${minutes ? ` ${minutes} min` : ''}`;
  }

  private calculateCompensatoryMinutes(
    scheduledExitMinutes: number,
    actualExitMinutes: number,
  ) {
    const overtime = Math.max(actualExitMinutes - scheduledExitMinutes, 0);
    return overtime >= 120 ? overtime : 0;
  }

  private calculateEarlyCompensatoryMinutes(
    scheduledEntryMinutes: number,
    actualEntryMinutes: number,
  ) {
    const earlyTime = Math.max(scheduledEntryMinutes - actualEntryMinutes, 0);
    return earlyTime >= 120 ? earlyTime : 0;
  }

  private calculateWeekendCompensatoryMinutes(
    actualEntryMinutes: number,
    actualExitMinutes: number,
  ) {
    return Math.max(actualExitMinutes - actualEntryMinutes, 0);
  }

  private isWeekendDate(value: string) {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;
    const date = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      12,
    );
    return date.getDay() === 0 || date.getDay() === 6;
  }

  private normalizeWatchDate(value: unknown) {
    const text = String(value || '');
    const match = text.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (match) return `${match[3]}-${match[2]}-${match[1]}`;
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
  }

  private validateSupportImage(base64?: string) {
    if (!base64) return null;
    const match = base64.match(
      /^data:(application\/pdf|image\/(?:jpeg|jpg|png|webp));base64,(.+)$/,
    );
    if (!match)
      throw new BadRequestException(
        'El respaldo debe ser un documento PDF o una imagen JPG, PNG o WEBP',
      );
    if (Buffer.byteLength(match[2], 'base64') > 10 * 1024 * 1024)
      throw new BadRequestException(
        'El documento de respaldo debe pesar 10 MB o menos',
      );
    return match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  }

  private timeToMinutes(value: string) {
    const [hours, minutes] = String(value || '')
      .split(':')
      .map(Number);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes))
      throw new BadRequestException('Horario inválido');
    return hours * 60 + minutes;
  }

  async reviewByBoss(
    id: string,
    dto: ReviewEmployeeExitPermitDto,
    currentEmployeeId: string,
  ) {
    const exitPermit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: { employee: true, area: true, boss_employee: true },
    });

    if (!exitPermit) {
      throw new NotFoundException('Solicitud de salida no encontrada');
    }

    if (exitPermit.stage !== ExitPermitStage.BOSS_REVIEW) {
      throw new BadRequestException(
        'Esta solicitud no está en etapa de revisión del jefe',
      );
    }

    if (exitPermit.boss_employee_id !== currentEmployeeId) {
      throw new ForbiddenException(
        'No tienes permiso para revisar esta solicitud',
      );
    }

    exitPermit.boss_status = dto.status;
    exitPermit.boss_observation = dto.observation ?? null;
    exitPermit.boss_reviewed_at = new Date();

    if (dto.status === ExitPermitStatus.APPROVED) {
      exitPermit.stage = ExitPermitStage.HR_REVIEW;
      exitPermit.status = ExitPermitStatus.PENDING;
      await this.prepareLiaisonReview(exitPermit);
    }

    if (dto.status === ExitPermitStatus.REJECTED) {
      exitPermit.stage = ExitPermitStage.COMPLETED;
      exitPermit.status = ExitPermitStatus.REJECTED;
    }

    const savedPermit = await this.exitPermitRepository.save(exitPermit);
    await this.notifyEmployeeOfStatus(
      savedPermit.employee,
      'pase de salida',
      dto.status,
      dto.status === ExitPermitStatus.APPROVED
        ? 'Su jefe aprobó la solicitud y fue enviada a Recursos Humanos para la revisión final.'
        : 'Su jefe denegó la solicitud.',
      dto.observation,
    );

    return savedPermit;
  }

  async findLiaisonInbox(currentEmployeeId: string) {
    const access =
      await this.regionalManagerService.getHrLiaisonAccess(currentEmployeeId);
    const regionalIds = access.assignments
      .filter((item) => item.permissions.exitPermits)
      .map((item) => item.regionalId);
    if (!regionalIds.length) return [];
    const permits = await this.exitPermitRepository.find({
      where: regionalIds.map((regionalId) => ({
        regional_id: regionalId,
        stage: ExitPermitStage.HR_REVIEW,
        status: ExitPermitStatus.PENDING,
        liaison_review_required: true,
        liaison_status: 'pending',
      })),
      relations: { employee: true, area: true },
      order: { created_at: 'DESC' },
    });
    return permits.map((permit) => ({
      id: permit.id,
      requestType: 'exit_permit',
      employeeName: this.employeeName(permit.employee),
      employeeCode: permit.employee?.biometric_id
        ? `EMP-${String(permit.employee.biometric_id).padStart(4, '0')}`
        : `EMP-${permit.employee_id.slice(0, 4).toUpperCase()}`,
      employeeInitials:
        `${permit.employee?.firstName?.[0] || ''}${permit.employee?.lastName?.[0] || ''}`.toUpperCase(),
      areaName: permit.area?.name || 'Sin área',
      regionalId: permit.regional_id,
      startDate: permit.exit_date,
      endDate: permit.end_date || permit.exit_date,
      exitTime: permit.exit_time,
      returnTime: permit.return_time,
      withoutReturn: permit.without_return,
      durationMinutes: this.getDurationInMinutes(
        permit.exit_time,
        permit.return_time,
      ),
      reason: permit.description,
      permitType: permit.permit_type,
      hasSupport: Boolean(permit.support_file_path),
      documentsComplete:
        this.isPersonalPermit(permit.permit_type) ||
        Boolean(permit.support_file_path),
      canApproveFinally: !access.assignments.find(
        (item) => item.regionalId === permit.regional_id,
      )?.isMainOffice,
      createdAt: permit.created_at,
    }));
  }

  async liaisonReview(
    id: string,
    dto: ReviewEmployeeExitPermitDto,
    currentEmployeeId: string,
  ) {
    const permit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: { employee: true },
    });
    if (
      !permit ||
      permit.stage !== ExitPermitStage.HR_REVIEW ||
      permit.liaison_status !== 'pending'
    ) {
      throw new BadRequestException(
        'El pase ya no está pendiente del enlace de RR. HH.',
      );
    }
    const liaison = await this.assertLiaisonPermission(
      currentEmployeeId,
      permit.regional_id!,
    );
    if (
      dto.status === ExitPermitStatus.APPROVED &&
      !this.isPersonalPermit(permit.permit_type) &&
      !permit.support_file_path
    ) {
      throw new BadRequestException(
        'No puede procesar el pase hasta que el empleado complete los documentos.',
      );
    }
    permit.liaison_employee_id = currentEmployeeId;
    permit.liaison_status = dto.status;
    permit.liaison_observation =
      [permit.liaison_observation, dto.observation?.trim()]
        .filter(Boolean)
        .join('\n') || null;
    permit.liaison_reviewed_at = new Date();
    if (dto.status === ExitPermitStatus.REJECTED) {
      permit.stage = ExitPermitStage.COMPLETED;
      permit.status = ExitPermitStatus.REJECTED;
    } else if (!liaison.regional?.is_main_office) {
      permit.stage = ExitPermitStage.COMPLETED;
      permit.status = ExitPermitStatus.APPROVED;
      permit.hr_status = ExitPermitStatus.APPROVED;
      permit.hr_employee_id = currentEmployeeId;
      permit.hr_reviewed_at = new Date();
    }
    const saved = await this.exitPermitRepository.save(permit);
    await this.notifyEmployeeOfStatus(
      permit.employee,
      'pase de salida',
      dto.status,
      dto.status === ExitPermitStatus.REJECTED
        ? 'El enlace regional de Recursos Humanos denegó su pase de salida.'
        : liaison.regional?.is_main_office
          ? 'El enlace de Recursos Humanos revisó favorablemente su pase. Continúa a aprobación central.'
          : 'El enlace regional de Recursos Humanos aprobó definitivamente su pase.',
      dto.observation,
    );
    return saved;
  }

  async requestSupportChange(
    id: string,
    observation: string,
    currentEmployeeId: string,
  ) {
    if (!currentEmployeeId)
      throw new ForbiddenException('No fue posible identificar al enlace.');
    const reason = observation?.trim();
    if (!reason || reason.length > 1000)
      throw new BadRequestException(
        'Indique un motivo de entre 1 y 1000 caracteres.',
      );
    const permit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: { employee: true },
    });
    if (!permit)
      throw new NotFoundException('Solicitud de salida no encontrada.');
    await this.assertLiaisonPermission(currentEmployeeId, permit.regional_id!);
    if (
      permit.stage !== ExitPermitStage.HR_REVIEW ||
      permit.status !== ExitPermitStatus.PENDING ||
      !permit.liaison_review_required ||
      permit.liaison_status !== 'pending'
    ) {
      throw new BadRequestException(
        'Solo puede solicitar cambios mientras el pase esté pendiente del enlace de RR. HH.',
      );
    }
    if (!permit.support_file_path)
      throw new BadRequestException(
        'El pase ya está pendiente de que el empleado adjunte un documento.',
      );
    const reviewer = await this.employeeRepository.findOneBy({
      id: currentEmployeeId,
    });
    const note = `[${new Date().toISOString()}] Cambio de documento solicitado por ${this.employeeName(reviewer!)}: ${reason}`;
    // Retain the old file for recovery; only detach it from the active request.
    const updated = await this.exitPermitRepository.update(
      {
        id,
        support_file_path: permit.support_file_path,
        stage: ExitPermitStage.HR_REVIEW,
        status: ExitPermitStatus.PENDING,
        liaison_status: 'pending',
        liaison_review_required: true,
      },
      {
        support_file_path: null,
        support_mime_type: null,
        liaison_observation: [permit.liaison_observation, note]
          .filter(Boolean)
          .join('\n'),
        updated_at: new Date(),
      },
    );
    if (updated.affected !== 1)
      throw new BadRequestException(
        'El pase cambió durante la revisión. Actualice la bandeja.',
      );
    const title = 'Solicitud de cambio de documento del pase de salida';
    const message = `El enlace de RR. HH. solicita que vuelva a adjuntar el respaldo de su pase de salida. Motivo: ${reason}`;
    const [email, push] = await Promise.allSettled([
      sendRequestNotification(
        permit.employee?.email,
        title,
        this.employeeName(permit.employee),
        message,
        [
          `Pase: ${permit.id}`,
          'La solicitud sigue pendiente de revisión; no ha sido denegada.',
        ],
        'https://sigerh.senasa.gob.hn/exit-permits/history',
      ),
      this.pushNotifications.sendToEmployee(
        permit.employee_id,
        title,
        message,
        '/exit-permits/history',
      ),
    ]);
    return {
      id,
      hasSupport: false,
      documentsComplete: this.isPersonalPermit(permit.permit_type),
      notificationWarning:
        email.status === 'rejected' ||
        !email.value ||
        push.status === 'rejected',
    };
  }

  private async prepareLiaisonReview(permit: EmployeeExitPermit) {
    if (!permit.regional_id) return;
    const liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        permit.regional_id,
        'exit_permits',
      );
    permit.liaison_review_required = liaisons.length > 0;
    permit.liaison_status = liaisons.length ? 'pending' : null;
  }

  private async assertLiaisonPermission(
    employeeId: string,
    regionalId: string,
  ) {
    const liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        regionalId,
        'exit_permits',
      );
    const liaison = liaisons.find((item) => item.employee_id === employeeId);
    if (!liaison)
      throw new ForbiddenException(
        'No tiene permiso de enlace para revisar este pase.',
      );
    return liaison;
  }

  async getSupport(id: string, currentEmployeeId: string) {
    const permit = await this.exitPermitRepository.findOneBy({ id });
    if (!permit?.support_file_path)
      throw new NotFoundException('Esta solicitud no tiene imagen de respaldo');
    // const canView =
    //   permit.employee_id === currentEmployeeId ||
    //   permit.boss_employee_id === currentEmployeeId ||
    //   permit.hr_employee_id === currentEmployeeId ||
    //   permit.stage === ExitPermitStage.HR_REVIEW;
    // if (!canView)
    //   throw new ForbiddenException(
    //     'No tiene permiso para consultar este respaldo',
    //   );
    return {
      mimeType: permit.support_mime_type || 'image/jpeg',
      absolutePath: this.storageService.getAbsolutePath(
        permit.support_file_path,
      ),
    };
  }

  async updateSupport(
    id: string,
    base64FileFoto: string,
    currentEmployeeId: string,
  ) {
    const permit = await this.exitPermitRepository.findOneBy({ id });
    if (!permit)
      throw new NotFoundException('Solicitud de salida no encontrada');
    if (permit.employee_id !== currentEmployeeId)
      throw new ForbiddenException(
        'Solo el empleado solicitante puede completar los documentos',
      );
    if (permit.stage === ExitPermitStage.COMPLETED)
      throw new BadRequestException(
        'No puede modificar documentos de una solicitud finalizada',
      );
    const mimeType = this.validateSupportImage(base64FileFoto)!;
    if (permit.support_file_path)
      this.storageService.deleteFile(permit.support_file_path);
    const extension =
      mimeType === 'application/pdf'
        ? 'pdf'
        : mimeType === 'image/png'
          ? 'png'
          : mimeType === 'image/webp'
            ? 'webp'
            : 'jpg';
    permit.support_file_path = this.storageService.saveBase64File(
      base64FileFoto,
      `exit-permits/${permit.id}`,
      `support.${extension}`,
    );
    permit.support_mime_type = mimeType;
    await this.exitPermitRepository.save(permit);
    return { id: permit.id, hasSupport: true, documentsComplete: true };
  }

  async uploadSupportByLiaison(
    id: string,
    base64FileFoto: string,
    currentEmployeeId: string,
  ) {
    const permit = await this.exitPermitRepository.findOneBy({ id });
    if (!permit)
      throw new NotFoundException('Solicitud de salida no encontrada');
    if (
      permit.stage !== ExitPermitStage.HR_REVIEW ||
      permit.status !== ExitPermitStatus.PENDING ||
      !permit.liaison_review_required ||
      permit.liaison_status !== 'pending'
    ) {
      throw new BadRequestException(
        'El pase ya no está pendiente de revisión por el enlace de RR. HH.',
      );
    }
    await this.assertLiaisonPermission(currentEmployeeId, permit.regional_id!);
    if (this.isPersonalPermit(permit.permit_type))
      throw new BadRequestException(
        'Los pases personales no requieren documento de respaldo.',
      );
    if (permit.support_file_path)
      throw new BadRequestException(
        'El pase ya tiene un documento. Utilice la opción de solicitar cambio si necesita reemplazarlo.',
      );

    const mimeType = this.validateSupportImage(base64FileFoto)!;
    const extension =
      mimeType === 'application/pdf'
        ? 'pdf'
        : mimeType === 'image/png'
          ? 'png'
          : mimeType === 'image/webp'
            ? 'webp'
            : 'jpg';
    permit.support_file_path = this.storageService.saveBase64File(
      base64FileFoto,
      `exit-permits/${permit.id}`,
      `support.${extension}`,
    );
    permit.support_mime_type = mimeType;
    await this.exitPermitRepository.save(permit);
    return { id: permit.id, hasSupport: true, documentsComplete: true };
  }

  private applyBossOwnershipFilter(query: any, currentEmployeeId: string) {
    return query.andWhere('permit.boss_employee_id = :currentEmployeeId', {
      currentEmployeeId,
    });
  }

  async reviewByHr(
    id: string,
    dto: ReviewEmployeeExitPermitDto,
    currentEmployeeId: string,
  ) {
    const exitPermit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: { employee: true, area: true, boss_employee: true },
    });

    if (!exitPermit) {
      throw new NotFoundException('Solicitud de salida no encontrada');
    }

    if (exitPermit.stage !== ExitPermitStage.HR_REVIEW) {
      throw new BadRequestException(
        'Esta solicitud no está en etapa de revisión de RRHH',
      );
    }

    if (
      dto.status === ExitPermitStatus.APPROVED &&
      !this.isPersonalPermit(exitPermit.permit_type) &&
      !exitPermit.support_file_path
    ) {
      throw new BadRequestException(
        'No puede aprobar el pase hasta que el empleado complete los documentos de respaldo',
      );
    }

    exitPermit.hr_status = dto.status;
    exitPermit.hr_employee_id = currentEmployeeId;
    exitPermit.hr_observation = dto.observation ?? null;
    exitPermit.hr_reviewed_at = new Date();

    exitPermit.stage = ExitPermitStage.COMPLETED;

    if (dto.status === ExitPermitStatus.APPROVED) {
      exitPermit.status = ExitPermitStatus.APPROVED;
    }

    if (dto.status === ExitPermitStatus.REJECTED) {
      exitPermit.status = ExitPermitStatus.REJECTED;
    }

    const savedPermit = await this.exitPermitRepository.save(exitPermit);
    const attachments =
      dto.status === ExitPermitStatus.APPROVED
        ? [
            {
              filename: `pase-salida-${savedPermit.id.slice(0, 8)}.pdf`,
              content: await this.pdfStreamToBuffer(
                this.printerService.createPdf(
                  buildEmployeeExitPermitReport(savedPermit),
                ),
              ),
              contentType: 'application/pdf',
            },
          ]
        : [];
    await this.notifyEmployeeOfStatus(
      savedPermit.employee,
      'pase de salida',
      dto.status,
      dto.status === ExitPermitStatus.APPROVED
        ? 'Recursos Humanos aprobó definitivamente su solicitud.'
        : 'Recursos Humanos denegó su solicitud.',
      dto.observation,
      attachments,
    );

    return savedPermit;
  }

  async findLiaisonApproved(currentEmployeeId: string) {
    const access =
      await this.regionalManagerService.getHrLiaisonAccess(currentEmployeeId);
    const assignments = access.assignments.filter(
      (item) => item.permissions.exitPermits && !item.isMainOffice,
    );
    const regionalIds = assignments.map((item) => item.regionalId);
    if (!regionalIds.length) return [];
    const today = this.localDateInTegucigalpa();
    const permits = await this.exitPermitRepository
      .createQueryBuilder('permit')
      .leftJoinAndSelect('permit.employee', 'employee')
      .leftJoinAndSelect('permit.area', 'area')
      .where('permit.regional_id IN (:...regionalIds)', { regionalIds })
      .andWhere('permit.status = :approvedStatus', {
        approvedStatus: ExitPermitStatus.APPROVED,
      })
      .andWhere('permit.hr_status = :approvedHrStatus', {
        approvedHrStatus: ExitPermitStatus.APPROVED,
      })
      .andWhere('permit.liaison_status = :liaisonApproved', {
        liaisonApproved: 'approved',
      })
      //.andWhere('permit.exit_date >= :today', { today })
      .orderBy('permit.exit_date', 'ASC')
      .addOrderBy('permit.created_at', 'DESC')
      .getMany();

    return permits.map((permit) => ({
      id: permit.id,
      requestType: 'exit_permit',
      employeeName: this.employeeName(permit.employee),
      employeeCode: permit.employee?.biometric_id
        ? `EMP-${String(permit.employee.biometric_id).padStart(4, '0')}`
        : `EMP-${permit.employee_id.slice(0, 4).toUpperCase()}`,
      employeeInitials:
        `${permit.employee?.firstName?.[0] || ''}${permit.employee?.lastName?.[0] || ''}`.toUpperCase(),
      areaName: permit.area?.name || 'Sin área',
      regionalId: permit.regional_id,
      startDate: permit.exit_date,
      endDate: permit.end_date || permit.exit_date,
      exitTime: permit.exit_time,
      returnTime: permit.return_time,
      withoutReturn: permit.without_return,
      durationMinutes: this.getDurationInMinutes(
        permit.exit_time,
        permit.return_time,
      ),
      reason: permit.description,
      permitType: permit.permit_type,
      hasSupport: Boolean(permit.support_file_path),
      documentsComplete: true,
      canApproveFinally: false,
      approvedForCancellation: true,
      canCancel: String(permit.exit_date).slice(0, 10) > today,
      createdAt: permit.created_at,
    }));
  }

  async cancelApprovedByHr(
    id: string,
    reason: string,
    currentEmployeeId: string,
  ) {
    if (!currentEmployeeId)
      throw new ForbiddenException(
        'No fue posible identificar al usuario de RR. HH.',
      );
    const permit = await this.exitPermitRepository.findOne({
      where: { id },
      relations: { employee: true },
    });
    if (!permit)
      throw new NotFoundException('Solicitud de salida no encontrada');
    const hrAreaIds =
      await this.areaManagersService.findAreaIdsByEmployeeAndRole(
        currentEmployeeId,
        AreaManagerRole.HR,
      );
    // if (!hrAreaIds.length && permit.hr_employee_id !== currentEmployeeId) {
    //   const liaison = permit.regional_id
    //     ? await this.assertLiaisonPermission(
    //         currentEmployeeId,
    //         permit.regional_id,
    //       ).catch(() => null)
    //     : null;
    //   if (!liaison || liaison.regional?.is_main_office) {
    //     throw new ForbiddenException(
    //       'Solo Recursos Humanos o el enlace autorizado de la regional puede cancelar este pase.',
    //     );
    //   }
    // }
    if (
      permit.status !== ExitPermitStatus.APPROVED ||
      permit.hr_status !== ExitPermitStatus.APPROVED
    ) {
      throw new BadRequestException(
        'Solo se pueden cancelar pases aprobados por RR. HH.',
      );
    }
    // if (
    //   String(permit.exit_date).slice(0, 10) <= this.localDateInTegucigalpa()
    // ) {
    //   throw new BadRequestException(
    //     'Solo se pueden cancelar pases con fecha futura.',
    //   );
    // }

    permit.status = ExitPermitStatus.CANCELLED;
    permit.cancelled_by_employee_id = currentEmployeeId;
    permit.cancelled_at = new Date();
    permit.cancellation_reason = reason.trim();
    const saved = await this.exitPermitRepository.save(permit);

    await this.notifyEmployeeOfStatus(
      saved.employee,
      'pase de salida',
      ExitPermitStatus.CANCELLED,
      'Recursos Humanos canceló un pase de salida previamente aprobado. Este pase ya no tendrá efecto en asistencia.',
      reason.trim(),
    );
    return saved;
  }

  private localDateInTegucigalpa() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Tegucigalpa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private applyHrStatusFilter(query: any, status: string) {
    switch (status) {
      case 'approved':
        return query
          .andWhere('permit.hr_status = :approvedStatus', {
            approvedStatus: ExitPermitStatus.APPROVED,
          })
          .andWhere('permit.stage = :completedStage', {
            completedStage: ExitPermitStage.COMPLETED,
          })
          .andWhere('permit.status = :approvedOverallStatus', {
            approvedOverallStatus: ExitPermitStatus.APPROVED,
          });
      case 'rejected':
        return query
          .andWhere('permit.hr_status = :rejectedStatus', {
            rejectedStatus: ExitPermitStatus.REJECTED,
          })
          .andWhere('permit.stage = :completedStage', {
            completedStage: ExitPermitStage.COMPLETED,
          });
      case 'all':
        return query.andWhere('permit.hr_status IN (:...hrStatuses)', {
          hrStatuses: [
            ExitPermitStatus.PENDING,
            ExitPermitStatus.APPROVED,
            ExitPermitStatus.REJECTED,
          ],
        });
      case 'pending':
      default:
        return query
          .andWhere('permit.hr_status = :pendingStatus', {
            pendingStatus: ExitPermitStatus.PENDING,
          })
          .andWhere('permit.stage = :hrStage', {
            hrStage: ExitPermitStage.HR_REVIEW,
          });
    }
  }

  private applyBossStatusFilter(query: any, status: string) {
    switch (status) {
      case 'approved':
        return query.andWhere('permit.boss_status = :approvedStatus', {
          approvedStatus: ExitPermitStatus.APPROVED,
        });
      case 'rejected':
        return query.andWhere('permit.boss_status = :rejectedStatus', {
          rejectedStatus: ExitPermitStatus.REJECTED,
        });
      case 'all':
        return query.andWhere('permit.boss_status IN (:...bossStatuses)', {
          bossStatuses: [
            ExitPermitStatus.PENDING,
            ExitPermitStatus.APPROVED,
            ExitPermitStatus.REJECTED,
          ],
        });
      case 'pending':
      default:
        return query
          .andWhere('permit.boss_status = :pendingStatus', {
            pendingStatus: ExitPermitStatus.PENDING,
          })
          .andWhere('permit.stage = :bossStage', {
            bossStage: ExitPermitStage.BOSS_REVIEW,
          });
    }
  }

  private mapExitPermitInboxItem(
    permit: EmployeeExitPermit,
    reviewer: 'boss' | 'hr',
  ) {
    const employee = permit.employee;
    const currentRecord = employee?.jobRecords?.find(
      (record) => String(record.status || '').toLowerCase() === 'active',
    );
    const fullName = [
      employee?.firstName,
      employee?.middleName,
      employee?.lastName,
      employee?.secondLastName,
    ]
      .filter(Boolean)
      .join(' ');
    const reviewedAt =
      reviewer === 'boss'
        ? permit.boss_reviewed_at || permit.updated_at || null
        : permit.hr_reviewed_at || permit.updated_at || null;

    return {
      id: permit.id,
      employeeId: employee?.id || null,
      employeeCode: employee?.biometric_id
        ? `EMP-${String(employee.biometric_id).padStart(4, '0')}`
        : employee?.id
          ? `EMP-${employee.id.slice(0, 4).toUpperCase()}`
          : 'EMP-0000',
      employeeName: fullName || 'Empleado sin nombre',
      employeeInitials:
        `${employee?.firstName?.[0] || ''}${employee?.lastName?.[0] || ''}`
          .toUpperCase()
          .trim(),
      departmentName:
        currentRecord?.area?.name || permit.area?.name || 'Sin área asignada',
      status:
        permit.status === ExitPermitStatus.CANCELLED
          ? ExitPermitStatus.CANCELLED
          : reviewer === 'boss'
            ? permit.boss_status
            : permit.hr_status,
      stage: permit.stage,
      exitDate: permit.exit_date,
      endDate: permit.end_date || permit.exit_date,
      exitTime: permit.exit_time,
      returnTime: permit.return_time,
      withoutReturn: permit.without_return,
      personalDuration: permit.personal_duration,
      hasSupport: Boolean(permit.support_file_path),
      documentsComplete:
        this.isPersonalPermit(permit.permit_type) ||
        Boolean(permit.support_file_path),
      description: permit.description,
      resolvedAt: reviewedAt,
      typeLabel: permit.permit_type || 'Personal',
      durationMinutes: this.getDurationInMinutes(
        permit.exit_time,
        permit.return_time,
      ),
      cancelledAt: permit.cancelled_at,
      cancellationReason: permit.cancellation_reason,
    };
  }

  private isPersonalPermit(permitType?: string | null) {
    return (
      String(permitType || '')
        .trim()
        .toLocaleLowerCase('es') === 'personal'
    );
  }

  private isCompensatoryPermit(permitType?: string | null) {
    return (
      String(permitType || '')
        .trim()
        .toLocaleLowerCase('es') === 'horas compensatorias'
    );
  }

  private isDisabilityPermit(permitType?: string | null) {
    return (
      String(permitType || '')
        .trim()
        .toLocaleLowerCase('es') === 'incapacidades'
    );
  }

  private isTherapyPermit(permitType?: string | null) {
    return (
      String(permitType || '')
        .trim()
        .toLocaleLowerCase('es') === 'permiso de terapia'
    );
  }

  private isStudyPermit(permitType?: string | null) {
    return (
      String(permitType || '')
        .trim()
        .toLocaleLowerCase('es') === 'permiso de estudio'
    );
  }

  private getDurationInMinutes(exitTime: string, returnTime: string | null) {
    if (!exitTime || !returnTime) {
      return null;
    }

    const [exitHour, exitMinute] = exitTime.split(':').map(Number);
    const [returnHour, returnMinute] = returnTime.split(':').map(Number);

    const exitTotalMinutes = exitHour * 60 + exitMinute;
    let returnTotalMinutes = returnHour * 60 + returnMinute;

    if (returnTotalMinutes < exitTotalMinutes) {
      returnTotalMinutes += 24 * 60;
    }

    return Math.max(returnTotalMinutes - exitTotalMinutes, 0);
  }

  private employeeName(employee: Employee | null | undefined) {
    return (
      [
        employee?.firstName,
        employee?.middleName,
        employee?.lastName,
        employee?.secondLastName,
      ]
        .filter(Boolean)
        .join(' ') || 'Empleado'
    );
  }

  private async notifyEmployeeOfStatus(
    employee: Employee,
    requestType: string,
    status: ExitPermitStatus,
    message: string,
    observation?: string,
    attachments: Array<{
      filename: string;
      content: Buffer;
      contentType: string;
    }> = [],
  ) {
    const statusLabel =
      status === ExitPermitStatus.APPROVED
        ? 'aprobado'
        : status === ExitPermitStatus.CANCELLED
          ? 'cancelado'
          : 'denegado';
    await sendRequestNotification(
      employee?.email,
      `${requestType.charAt(0).toUpperCase() + requestType.slice(1)} ${
        statusLabel
      }`,
      this.employeeName(employee),
      message,
      observation ? [`Observación: ${observation}`] : [],
      'https://sigerh.senasa.gob.hn/exit-permits/history',
      attachments,
    );
    await this.pushNotifications.sendToEmployee(
      employee?.id,
      `Pase de salida ${statusLabel}`,
      message,
      '/exit-permits/history',
    );
  }

  private pdfStreamToBuffer(pdf: NodeJS.ReadableStream & { end: () => void }) {
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      pdf.on('data', (chunk: Buffer | Uint8Array) =>
        chunks.push(Buffer.from(chunk)),
      );
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);
      pdf.end();
    });
  }
}
