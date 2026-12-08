import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, In, Repository } from 'typeorm';
import { PrinterService } from '../../common/printer/printer.service';
import { sendRequestNotification } from '../../common/helpers/send-email.helper';
import { VacationPeriodStatus } from '../../common/enums/vacation.enums';
import { Components } from '../components/entities/components.entity';
import { EmployeeVacationPeriod } from '../employee-vacation-period/entities/employee-vacation-period.entity';
import { EmployeeUnpaidLeave } from '../employees/entities/employee-unpaid-leave.entity';
import { Employee } from '../employees/entities/employee.entity';
import { Holiday } from '../holiday/entities/holiday.entity';
import { RegionalManagerService } from '../area-manager/regional-manager.service';
import { AreaManagerService } from '../area-manager/area-manager.service';
import { AreaManagerRole } from '../area-manager/interfaces/area-manager-role.enum';
import { ApprovalRoutingService } from '../area-manager/approval-routing.service';
import { StorageService } from '../../common/services/storage.service';
import { RolUser } from '../rol-user/entities/rol-user.entity';
import { User } from '../users/entities/user.entity';
import { CreateLeaveRequestDto } from './dto/create-leave-request.dto';
import { ListLeaveRequestsDto } from './dto/list-leave-requests.dto';
import { ReviewLeaveRequestDto } from './dto/review-leave-request.dto';
import { UpdateLeaveDocumentsDto } from './dto/update-leave-documents.dto';
import { UpdateLeaveClassificationDto } from './dto/update-leave-classification.dto';
import { LeaveRequest } from './entities/leave-request.entity';
import { LeaveVacationImpact } from './entities/leave-vacation-impact.entity';
import { LeaveRequestDocument } from './entities/leave-request-document.entity';
import {
  LeaveRequestStage,
  LeaveRequestStatus,
  LeaveRequestType,
  LeaveReasonType,
  LeaveRelationship,
  LeaveMarriageType,
} from './enums/leave-request.enums';
import {
  buildLeaveRequestReport,
  LeavePdfDestination,
} from './reports/leave-request.report';
import { PushNotificationsService } from '../push-notifications/push-notifications.service';
import { RequestAdvanceAuthorizationsService } from '../request-advance-authorizations/request-advance-authorizations.service';
import { AdvanceAuthorizationType } from '../request-advance-authorizations/entities/request-advance-authorization.entity';
import { catalogForRegime, LeaveLegalRegime, leaveRegimeForModality } from './leave-legal-catalog';

export const finalLeaveDocumentKinds = (
  businessDays: number,
): LeavePdfDestination[] =>
  businessDays > 3 ? ['DIRECTOR', 'FINAL'] : ['FINAL'];

@Injectable()
export class LeaveRequestsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(LeaveRequest)
    private readonly requestRepository: Repository<LeaveRequest>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Holiday)
    private readonly holidayRepository: Repository<Holiday>,
    @InjectRepository(Components)
    private readonly componentRepository: Repository<Components>,
    @InjectRepository(RolUser)
    private readonly roleUserRepository: Repository<RolUser>,
    @InjectRepository(LeaveRequestDocument)
    private readonly documentRepository: Repository<LeaveRequestDocument>,
    private readonly regionalManagerService: RegionalManagerService,
    private readonly areaManagerService: AreaManagerService,
    private readonly approvalRoutingService: ApprovalRoutingService,
    private readonly configService: ConfigService,
    private readonly printerService: PrinterService,
    private readonly storageService: StorageService,
    private readonly pushNotifications: PushNotificationsService,
    private readonly advanceAuthorizations: RequestAdvanceAuthorizationsService,
  ) {}

  async initializeModule() {
    await this.dataSource.query(
      'CREATE SEQUENCE IF NOT EXISTS leave_request_number_seq START WITH 1 INCREMENT BY 1',
    );
    await this.ensurePermissionComponent();
  }

  async ensurePermissionComponent() {
    const systemId = this.configService.get<string>(
      'DEFAULT_SYSTEM_ID',
      '6816a2e5-085a-4d96-8a36-a8546d886051',
    );
    const existing = await this.componentRepository.findOne({
      where: { system_id: systemId, description: 'Licencias' },
    });
    if (existing) return existing;

    const last = await this.componentRepository.findOne({
      where: { system_id: systemId },
      order: { orden: 'DESC' },
    });
    return this.componentRepository.save(
      this.componentRepository.create({
        description: 'Licencias',
        system_id: systemId,
        orden: Number(last?.orden || 0) + 1,
        visible: true,
      }),
    );
  }

  async create(requesterId: string, dto: CreateLeaveRequestDto) {
    const employee = await this.resolveEmployee(requesterId);
    const startDate = this.normalizeDate(dto.startDate);
    const endDate = this.normalizeDate(dto.endDate);
    const advanceAuthorization = await this.advanceAuthorizations.requireIfNeeded(employee.id, AdvanceAuthorizationType.LEAVE, startDate, dto.useAuthorization !== false);
    if (endDate < startDate) {
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha inicial.',
      );
    }

    const activeJob = employee.jobRecords?.find(
      (record) => String(record.status || '').toLowerCase() === 'active',
    );
    const legalRegime = leaveRegimeForModality(activeJob?.modality?.name);
    if (!activeJob?.area_id || !employee.regional_id) {
      throw new BadRequestException(
        'El empleado no tiene área y regional activas configuradas.',
      );
    }

    const businessDays = await this.countBusinessDays(startDate, endDate);
    if (businessDays <= 0) {
      throw new BadRequestException(
        'El rango debe contener al menos un día laboral.',
      );
    }
    const overlapping = await this.requestRepository
      .createQueryBuilder('request')
      .where('request.employeeId = :employeeId', { employeeId: employee.id })
      .andWhere('request.status != :rejected', {
        rejected: LeaveRequestStatus.REJECTED,
      })
      .andWhere(
        'request.startDate <= :endDate AND request.endDate >= :startDate',
        {
          startDate,
          endDate,
        },
      )
      .getExists();
    if (overlapping) {
      throw new BadRequestException(
        'Ya existe una licencia activa que se cruza con ese rango.',
      );
    }

    const sequence = await this.dataSource.query(
      `SELECT nextval('leave_request_number_seq') AS value`,
    );
    const requestNumber = `SOL-${String(sequence[0].value).padStart(6, '0')}`;
    const type = dto.type;
    this.validateLegalRequest(dto, businessDays, legalRegime);

    const regionalManager =
      await this.regionalManagerService.findActiveByRegional(
        employee.regional_id,
      );
    const areaApproval =
      await this.approvalRoutingService.resolveAreaOrMainManager(
        employee.id,
        activeJob.area_id,
        employee.regional_id,
      );
    const isMainOffice = Boolean(employee.regional?.is_main_office);
    if (!isMainOffice && !regionalManager) {
      throw new BadRequestException(
        'No existe un jefe regional activo para la regional del empleado.',
      );
    }

    const saved = await this.requestRepository.save(
      this.requestRepository.create({
        requestNumber,
        employeeId: employee.id,
        areaId: activeJob.area_id,
        regionalId: employee.regional_id,
        startDate,
        endDate,
        businessDays,
        type,
        reasonType: dto.reasonType,
        legalRegime,
        relationship: dto.relationship || null,
        differentDomicile: Boolean(dto.differentDomicile),
        marriageType: dto.marriageType || null,
        reason: dto.reason.trim(),
        stage: isMainOffice
          ? LeaveRequestStage.AREA_REVIEW
          : LeaveRequestStage.REGIONAL_REVIEW,
        status: LeaveRequestStatus.PENDING,
        regionalManagerEmployeeId: isMainOffice
          ? null
          : regionalManager!.employee_id,
        regionalStatus: LeaveRequestStatus.PENDING,
        regionalObservation: null,
        regionalReviewedAt: null,
        areaManagerEmployeeId: areaApproval.employeeId,
        areaStatus: LeaveRequestStatus.PENDING,
        areaObservation: null,
        areaReviewedAt: null,
        hrEmployeeId: null,
        hrStatus: LeaveRequestStatus.PENDING,
        hrObservation: null,
        hrReviewedAt: null,
        liaisonReviewRequired: false,
        liaisonEmployeeId: null,
        liaisonRegionalId: null,
        liaisonStatus: null,
        liaisonObservation: null,
        liaisonReviewedAt: null,
        classificationHistory: [],
        directorEmployeeId: null,
        directorStatus: LeaveRequestStatus.PENDING,
        directorObservation: null,
        directorReviewedAt: null,
        vacationImpactApplied: false,
        vacationImpactAppliedAt: null,
      }),
    );
    const documents = dto.documents || [];
    for (const document of documents) {
      const extension = this.extensionForMime(document.mimeType);
      const filePath = this.storageService.saveBase64File(
        document.base64,
        `leave-requests/${saved.id}`,
        `${document.code}-${saved.id}.${extension}`,
      );
      await this.documentRepository.save(
        this.documentRepository.create({
          leaveRequestId: saved.id,
          code: document.code,
          originalName: document.name,
          mimeType: document.mimeType,
          filePath,
        }),
      );
    }
    await this.advanceAuthorizations.consume(advanceAuthorization);

    await sendRequestNotification(
      employee.email,
      `Solicitud ${requestNumber} registrada`,
      this.employeeName(employee),
      `Su solicitud de licencia ${type === LeaveRequestType.PAID ? 'remunerada' : 'no remunerada'} fue enviada al primer nivel de aprobación.`,
      [
        `Días laborales: ${businessDays}`,
        `Período: ${startDate} al ${endDate}`,
      ],
    );
    await this.pushNotifications.sendToEmployee(
      isMainOffice ? areaApproval.employeeId : regionalManager!.employee_id,
      `Nueva licencia ${requestNumber}`,
      `${this.employeeName(employee)} envió una solicitud pendiente de revisión.`,
      '/leave-manager-requests/pending',
    );

    return this.findOneForEmployee(saved.id, requesterId);
  }

  async findMine(requesterId: string) {
    const employee = await this.resolveEmployee(requesterId);
    const requests = await this.requestRepository.find({
      where: { employeeId: employee.id },
      relations: { area: true, vacationImpacts: true, documents: true },
      order: { createdAt: 'DESC' },
    });
    return requests.map((request) => this.withDocumentStatus(request));
  }

  async getMyLegalCatalog(requesterId: string) {
    const employee = await this.resolveEmployee(requesterId);
    const activeJob = employee.jobRecords?.find(
      (record) => String(record.status || '').toLowerCase() === 'active',
    );
    const regime = leaveRegimeForModality(activeJob?.modality?.name);
    return { regime, employmentType: regime === LeaveLegalRegime.AGREEMENT ? 'ACUERDO' : 'CONTRATO', items: catalogForRegime(regime) };
  }

  async createApprovedByHrWithManager(
    input: {
      employeeId: string;
      startDate: string;
      endDate: string;
      reasonType: LeaveReasonType;
      type: LeaveRequestType;
      relationship: LeaveRelationship | null;
      differentDomicile: boolean;
      marriageType: LeaveMarriageType | null;
      reason: string;
      createdByUserId: string | null;
    },
    manager: any,
  ) {
    if (input.endDate < input.startDate) {
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha inicial.',
      );
    }
    const businessDays = await this.countBusinessDays(
      input.startDate,
      input.endDate,
    );
    if (businessDays <= 0) {
      throw new BadRequestException(
        'El rango debe contener al menos un día laboral.',
      );
    }
    if (
      [
        LeaveReasonType.DEATH,
        LeaveReasonType.IHSS,
        LeaveReasonType.FAMILY_CARE,
      ].includes(input.reasonType) &&
      !input.relationship
    ) {
      throw new BadRequestException(
        'Seleccione el parentesco o la persona relacionada.',
      );
    }
    if (input.reasonType === LeaveReasonType.MARRIAGE && !input.marriageType) {
      throw new BadRequestException('Seleccione el tipo de matrimonio.');
    }
    const employee = await manager.findOne(Employee, {
      where: { id: input.employeeId },
      relations: { regional: true, jobRecords: { area: true, modality: true } },
    });
    if (!employee) throw new BadRequestException('Empleado no encontrado.');
    const activeJob = employee.jobRecords?.find(
      (record: any) => String(record.status || '').toUpperCase() === 'ACTIVE',
    );
    const legalRegime = leaveRegimeForModality(activeJob?.modality?.name);
    this.validateLegalRequest(
      {
        type: input.type,
        reasonType: input.reasonType,
        relationship: input.relationship ?? undefined,
        differentDomicile: input.differentDomicile,
        marriageType: input.marriageType ?? undefined,
        startDate: input.startDate,
        endDate: input.endDate,
        reason: input.reason,
        documents: [],
      },
      businessDays,
      legalRegime,
    );
    if (!activeJob?.area_id) {
      throw new BadRequestException(
        'El empleado no tiene un registro laboral activo con área asignada.',
      );
    }
    const overlapping = await manager
      .createQueryBuilder(LeaveRequest, 'request')
      .where('request.employeeId = :employeeId', {
        employeeId: input.employeeId,
      })
      .andWhere('request.status != :rejected', {
        rejected: LeaveRequestStatus.REJECTED,
      })
      .andWhere(
        'request.startDate <= :endDate AND request.endDate >= :startDate',
        {
          startDate: input.startDate,
          endDate: input.endDate,
        },
      )
      .getExists();
    if (overlapping) {
      throw new BadRequestException(
        'Ya existe una licencia activa que se cruza con ese rango.',
      );
    }
    const creator = input.createdByUserId
      ? await manager.findOne(User, { where: { id: input.createdByUserId } })
      : null;
    const director = businessDays > 3 ? await this.getMainDirector() : null;
    const sequence = await manager.query(
      `SELECT nextval('leave_request_number_seq') AS value`,
    );
    const now = new Date();
    const request = manager.create(LeaveRequest, {
      requestNumber: `SOL-${String(sequence[0].value).padStart(6, '0')}`,
      employeeId: employee.id,
      areaId: activeJob.area_id,
      regionalId: employee.regional_id,
      startDate: input.startDate,
      endDate: input.endDate,
      businessDays,
      type: input.type,
      reasonType: input.reasonType,
      legalRegime,
      relationship: input.relationship,
      differentDomicile: input.differentDomicile,
      marriageType: input.marriageType,
      reason: input.reason,
      stage: LeaveRequestStage.COMPLETED,
      status: LeaveRequestStatus.APPROVED,
      regionalManagerEmployeeId: null,
      regionalStatus: LeaveRequestStatus.APPROVED,
      regionalObservation: 'Registro directo realizado por Recursos Humanos.',
      regionalReviewedAt: now,
      areaManagerEmployeeId: null,
      areaStatus: LeaveRequestStatus.APPROVED,
      areaObservation: 'Registro directo realizado por Recursos Humanos.',
      areaReviewedAt: now,
      hrEmployeeId: creator?.employeeId || null,
      hrStatus: LeaveRequestStatus.APPROVED,
      hrObservation: input.reason,
      hrReviewedAt: now,
      liaisonReviewRequired: false,
      liaisonEmployeeId: null,
      liaisonRegionalId: null,
      liaisonStatus: null,
      liaisonObservation: null,
      liaisonReviewedAt: null,
      classificationHistory: [],
      directorEmployeeId: director?.employee_id || null,
      directorStatus:
        businessDays > 3
          ? LeaveRequestStatus.APPROVED
          : LeaveRequestStatus.PENDING,
      directorObservation:
        businessDays > 3
          ? 'Resolución emitida mediante registro directo de Recursos Humanos.'
          : null,
      directorReviewedAt: businessDays > 3 ? now : null,
      vacationImpactApplied: false,
      vacationImpactAppliedAt: null,
    });
    await manager.save(LeaveRequest, request);
    if (request.type === LeaveRequestType.UNPAID) {
      await this.applyUnpaidLeaveImpact(request, manager);
    }
    await manager.save(LeaveRequest, request);
    request.vacationImpacts = await manager.find(LeaveVacationImpact, {
      where: { leaveRequestId: request.id },
    });
    return request;
  }

  async updateDocuments(
    requesterId: string,
    id: string,
    dto: UpdateLeaveDocumentsDto,
  ) {
    const employee = await this.resolveEmployee(requesterId);
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: { documents: true },
    });
    if (!request)
      throw new NotFoundException('Solicitud de licencia no encontrada.');
    if (request.employeeId !== employee.id)
      throw new ForbiddenException(
        'Solo el empleado solicitante puede completar los documentos.',
      );
    if (
      request.status !== LeaveRequestStatus.PENDING ||
      request.stage === LeaveRequestStage.COMPLETED
    ) {
      throw new BadRequestException(
        'No puede modificar documentos de una licencia finalizada.',
      );
    }
    this.validateDocuments(dto.documents || []);
    const allowed = new Set(
      this.requiredDocumentCodes(request.reasonType, request.relationship),
    );
    for (const document of dto.documents || []) {
      if (!allowed.has(document.code))
        throw new BadRequestException(
          'El documento no corresponde a esta licencia.',
        );
      const previous = request.documents?.find(
        (item) => item.code === document.code,
      );
      const extension = this.extensionForMime(document.mimeType);
      const filePath = this.storageService.saveBase64File(
        document.base64,
        `leave-requests/${request.id}`,
        `${document.code}-${Date.now()}.${extension}`,
      );
      if (previous) {
        this.storageService.deleteFile(previous.filePath);
        previous.originalName = document.name;
        previous.mimeType = document.mimeType;
        previous.filePath = filePath;
        await this.documentRepository.save(previous);
      } else {
        await this.documentRepository.save(
          this.documentRepository.create({
            leaveRequestId: request.id,
            code: document.code,
            originalName: document.name,
            mimeType: document.mimeType,
            filePath,
          }),
        );
      }
    }
    return this.withDocumentStatus(await this.getById(request.id));
  }

  async findHrInbox(requesterId: string, query: ListLeaveRequestsDto) {
    await this.assertHrAccess(requesterId);
    return this.findInbox(query, 'HR', null);
  }

  async findManagerInbox(requesterId: string, query: ListLeaveRequestsDto) {
    const employee = await this.resolveEmployee(requesterId);
    const finalApprover = await this.getMainDirector();
    if (finalApprover.employee_id === employee.id) {
      return this.findInbox(query, 'DIRECTOR', null);
    }
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 8, 1), 50);
    const builder = this.requestRepository
      .createQueryBuilder('request')
      .innerJoinAndSelect('request.employee', 'employee')
      .innerJoinAndSelect('request.area', 'area')
      .innerJoinAndSelect('request.regional', 'regional')
      .leftJoinAndSelect('request.documents', 'documents');
    if (query.status === 'approved') {
      builder.where(
        `(
        (request.regionalManagerEmployeeId = :employeeId AND request.regionalStatus = :approved)
        OR (request.areaManagerEmployeeId = :employeeId AND request.areaStatus = :approved)
      )`,
        { employeeId: employee.id, approved: LeaveRequestStatus.APPROVED },
      );
    } else if (query.status === 'rejected') {
      builder.where(
        `(
        (request.regionalManagerEmployeeId = :employeeId AND request.regionalStatus = :rejected)
        OR (request.areaManagerEmployeeId = :employeeId AND request.areaStatus = :rejected)
      )`,
        { employeeId: employee.id, rejected: LeaveRequestStatus.REJECTED },
      );
    } else if ((query.status || 'pending') === 'pending') {
      builder
        .where(
          `(
        (request.stage = :regionalStage AND request.regionalManagerEmployeeId = :employeeId)
        OR (request.stage = :areaStage AND request.areaManagerEmployeeId = :employeeId)
      )`,
          {
            regionalStage: LeaveRequestStage.REGIONAL_REVIEW,
            areaStage: LeaveRequestStage.AREA_REVIEW,
            employeeId: employee.id,
          },
        )
        .andWhere('request.status = :pending', {
          pending: LeaveRequestStatus.PENDING,
        });
    }
    builder.orderBy('request.createdAt', 'DESC');
    const [data, total] = await builder
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      data: data.map((request) => this.withDocumentStatus(request)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async reviewByManager(
    requesterId: string,
    id: string,
    dto: ReviewLeaveRequestDto,
  ) {
    const reviewer = await this.resolveEmployee(requesterId);
    this.assertDecision(dto.status);
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: { employee: true, regional: true, documents: true },
    });
    if (!request)
      throw new NotFoundException('Solicitud de licencia no encontrada.');

    if (request.stage === LeaveRequestStage.DIRECTOR_REVIEW) {
      return this.reviewByDirector(requesterId, id, dto);
    }
    if (request.status !== LeaveRequestStatus.PENDING)
      throw new BadRequestException('La solicitud ya fue procesada.');

    const isRegionalStep = request.stage === LeaveRequestStage.REGIONAL_REVIEW;
    const isAreaStep = request.stage === LeaveRequestStage.AREA_REVIEW;
    const assignedId = isRegionalStep
      ? request.regionalManagerEmployeeId
      : request.areaManagerEmployeeId;
    if ((!isRegionalStep && !isAreaStep) || assignedId !== reviewer.id) {
      throw new ForbiddenException(
        'No tiene autorización para revisar esta licencia.',
      );
    }
    if (dto.status === LeaveRequestStatus.APPROVED)
      this.assertDocumentsComplete(request);

    const now = new Date();
    if (isRegionalStep) {
      request.regionalStatus = dto.status;
      request.regionalObservation = dto.observation?.trim() || null;
      request.regionalReviewedAt = now;
    } else {
      request.areaStatus = dto.status;
      request.areaObservation = dto.observation?.trim() || null;
      request.areaReviewedAt = now;
    }

    if (dto.status === LeaveRequestStatus.REJECTED) {
      request.status = LeaveRequestStatus.REJECTED;
      request.stage = LeaveRequestStage.COMPLETED;
    } else {
      request.stage = isRegionalStep
        ? LeaveRequestStage.AREA_REVIEW
        : LeaveRequestStage.HR_REVIEW;
      if (!isRegionalStep) await this.prepareLiaisonReview(request);
    }
    await this.requestRepository.save(request);
    await sendRequestNotification(
      request.employee.email,
      `Licencia ${request.requestNumber} ${dto.status === LeaveRequestStatus.APPROVED ? 'aprobada' : 'denegada'}`,
      this.employeeName(request.employee),
      dto.status === LeaveRequestStatus.APPROVED
        ? `La solicitud avanzó al siguiente nivel de aprobación.`
        : 'La solicitud fue denegada.',
      dto.observation ? [`Observación: ${dto.observation}`] : [],
    );
    await this.pushNotifications.sendToEmployee(
      request.employee.id,
      `Licencia ${request.requestNumber} ${dto.status === LeaveRequestStatus.APPROVED ? 'aprobada' : 'denegada'}`,
      dto.status === LeaveRequestStatus.APPROVED
        ? 'La solicitud avanzó al siguiente nivel de aprobación.'
        : 'La solicitud fue denegada.',
      '/leave-requests/history',
    );
    if (dto.status === LeaveRequestStatus.APPROVED && isRegionalStep) {
      await this.pushNotifications.sendToEmployee(
        request.areaManagerEmployeeId,
        `Licencia ${request.requestNumber} pendiente`,
        'Tienes una licencia pendiente de revisión de jefatura.',
        '/leave-manager-requests/pending',
      );
    }
    return this.getById(id);
  }

  async findDirectorInbox(requesterId: string, query: ListLeaveRequestsDto) {
    const employee = await this.resolveEmployee(requesterId);
    await this.assertMainDirector(employee.id);
    // La bandeja pertenece al rol vigente, no a la persona que estaba
    // configurada cuando la solicitud llegó originalmente a Dirección.
    return this.findInbox(query, 'DIRECTOR', null);
  }

  async findLiaisonInbox(requesterId: string) {
    const employee = await this.resolveEmployee(requesterId);
    const access = await this.regionalManagerService.getHrLiaisonAccess(
      employee.id,
    );
    const regionalIds = access.assignments
      .filter((item) => item.permissions.leaves)
      .map((item) => item.regionalId);
    if (!regionalIds.length) return [];
    const requests = await this.requestRepository
      .createQueryBuilder('request')
      .leftJoinAndSelect('request.employee', 'employee')
      .leftJoinAndSelect('request.area', 'area')
      .leftJoinAndSelect('request.documents', 'documents')
      .where(
        'COALESCE(request.liaisonRegionalId, request.regionalId) IN (:...regionalIds)',
        { regionalIds },
      )
      .andWhere('request.stage = :stage', {
        stage: LeaveRequestStage.HR_REVIEW,
      })
      .andWhere('request.status = :status', {
        status: LeaveRequestStatus.PENDING,
      })
      .andWhere('request.liaisonReviewRequired = true')
      .andWhere('request.liaisonStatus = :liaisonStatus', {
        liaisonStatus: 'PENDING',
      })
      .orderBy('request.createdAt', 'DESC')
      .getMany();
    return requests.map((request) => ({
      id: request.id,
      requestType: 'leave',
      requestNumber: request.requestNumber,
      employeeName: this.employeeName(request.employee),
      areaName: request.area?.name || 'Sin área',
      regionalId: request.regionalId,
      startDate: request.startDate,
      endDate: request.endDate,
      days: request.businessDays,
      reason: request.reason,
      leaveType: request.type,
      reasonType: request.reasonType,
      relationship: request.relationship,
      differentDomicile: request.differentDomicile,
      marriageType: request.marriageType,
      documents: request.documents,
      documentsComplete: this.withDocumentStatus(request).documentsComplete,
      missingDocumentCodes:
        this.withDocumentStatus(request).missingDocumentCodes,
      canApproveFinally: false,
      createdAt: request.createdAt,
    }));
  }

  async findLiaisonApproved(requesterId: string) {
    const employee = await this.resolveEmployee(requesterId);
    const access = await this.regionalManagerService.getHrLiaisonAccess(
      employee.id,
    );
    const regionalIds = access.assignments
      .filter((item) => item.permissions.leaves)
      .map((item) => item.regionalId);
    if (!regionalIds.length) return [];
    const requests = await this.requestRepository
      .createQueryBuilder('request')
      .innerJoinAndSelect('request.employee', 'employee')
      .innerJoinAndSelect('request.area', 'area')
      .leftJoinAndSelect('request.documents', 'documents')
      .where('request.regionalId IN (:...regionalIds)', { regionalIds })
      .andWhere('request.hrStatus = :approved', {
        approved: LeaveRequestStatus.APPROVED,
      })
      .orderBy('request.hrReviewedAt', 'DESC')
      .getMany();
    return requests.map((request) => ({
      id: request.id,
      requestType: 'leave',
      requestNumber: request.requestNumber,
      employeeName: this.employeeName(request.employee),
      areaName: request.area?.name || 'Sin área',
      regionalId: request.regionalId,
      startDate: request.startDate,
      endDate: request.endDate,
      days: request.businessDays,
      reason: request.reason,
      leaveType: request.type,
      reasonType: request.reasonType,
      relationship: request.relationship,
      differentDomicile: request.differentDomicile,
      marriageType: request.marriageType,
      documents: request.documents,
      documentsComplete: this.withDocumentStatus(request).documentsComplete,
      canApproveFinally: false,
      approvedByHr: true,
      finalResolutionAvailable:
        request.stage === LeaveRequestStage.COMPLETED &&
        request.status === LeaveRequestStatus.APPROVED,
      createdAt: request.hrReviewedAt || request.createdAt,
    }));
  }

  async updateClassificationByLiaison(
    requesterId: string,
    id: string,
    dto: UpdateLeaveClassificationDto,
  ) {
    const reviewer = await this.resolveEmployee(requesterId);
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: { employee: true, documents: true },
    });
    const pendingAtLiaison = Boolean(
      request &&
      request.stage === LeaveRequestStage.HR_REVIEW &&
      request.status === LeaveRequestStatus.PENDING &&
      request.liaisonStatus === 'PENDING',
    );
    const approvedByHr = request?.hrStatus === LeaveRequestStatus.APPROVED;
    if (!request || (!pendingAtLiaison && !approvedByHr)) {
      throw new BadRequestException(
        'La clasificación solo puede corregirse mientras la licencia está pendiente del enlace de RR. HH.',
      );
    }
    const liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.liaisonRegionalId || request.regionalId,
        'leaves',
      );
    if (!liaisons.some((item) => item.employee_id === reviewer.id)) {
      throw new ForbiddenException(
        'No tiene permiso para corregir esta licencia.',
      );
    }

    const startDate = this.normalizeDate(dto.startDate || request.startDate);
    const endDate = this.normalizeDate(dto.endDate || request.endDate);
    if (endDate < startDate) {
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la fecha inicial.',
      );
    }
    const businessDays = await this.countBusinessDays(startDate, endDate);
    if (businessDays <= 0) {
      throw new BadRequestException(
        'El rango debe contener al menos un día laboral.',
      );
    }
    const overlapping = await this.requestRepository
      .createQueryBuilder('other')
      .where('other.employeeId = :employeeId', {
        employeeId: request.employeeId,
      })
      .andWhere('other.id != :id', { id: request.id })
      .andWhere('other.status != :rejected', {
        rejected: LeaveRequestStatus.REJECTED,
      })
      .andWhere('other.startDate <= :endDate AND other.endDate >= :startDate', {
        startDate,
        endDate,
      })
      .getExists();
    if (overlapping) {
      throw new BadRequestException(
        'El nuevo período se cruza con otra licencia activa del empleado.',
      );
    }
    this.validateLegalRequest(
      {
        ...dto,
        startDate,
        endDate,
        reason: request.reason,
        documents: [],
      },
      businessDays,
      request.legalRegime,
    );
    if (approvedByHr && request.type !== dto.type) {
      throw new BadRequestException(
        'Después de la aprobación de RR. HH. no se puede cambiar la condición remunerada de la licencia.',
      );
    }
    const previous = this.classificationSnapshot(request);
    request.type = dto.type;
    request.reasonType = dto.reasonType;
    request.relationship = dto.relationship || null;
    request.differentDomicile = Boolean(dto.differentDomicile);
    request.marriageType = dto.marriageType || null;
    request.startDate = startDate;
    request.endDate = endDate;
    request.businessDays = businessDays;
    if (
      approvedByHr &&
      request.stage === LeaveRequestStage.DIRECTOR_REVIEW &&
      businessDays <= 3
    ) {
      request.stage = LeaveRequestStage.COMPLETED;
      request.status = LeaveRequestStatus.APPROVED;
      request.directorEmployeeId = null;
      request.directorStatus = LeaveRequestStatus.PENDING;
      request.directorObservation = null;
      request.directorReviewedAt = null;
      if (
        request.type === LeaveRequestType.UNPAID &&
        !request.vacationImpactApplied
      ) {
        await this.applyUnpaidLeaveImpact(request, this.dataSource.manager);
      }
    }
    const current = this.classificationSnapshot(request);
    request.classificationHistory = [
      ...(request.classificationHistory || []),
      {
        changedAt: new Date().toISOString(),
        changedByEmployeeId: reviewer.id,
        correctionReason: dto.correctionReason.trim(),
        previous,
        current,
      },
    ];
    await this.requestRepository.save(request);
    return this.withDocumentStatus(await this.getById(id));
  }

  async updateDocumentsByLiaison(
    requesterId: string,
    id: string,
    dto: UpdateLeaveDocumentsDto,
  ) {
    const reviewer = await this.resolveEmployee(requesterId);
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: { documents: true },
    });
    if (!request) {
      throw new NotFoundException('Solicitud de licencia no encontrada.');
    }
    const liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.liaisonRegionalId || request.regionalId,
        'leaves',
      );
    if (!liaisons.some((item) => item.employee_id === reviewer.id)) {
      throw new ForbiddenException(
        'No tiene permiso para modificar los documentos de esta licencia.',
      );
    }
    this.validateDocuments(dto.documents || []);
    const allowed = new Set(
      this.requiredDocumentCodes(request.reasonType, request.relationship),
    );
    for (const document of dto.documents || []) {
      if (!allowed.has(document.code)) {
        throw new BadRequestException(
          'El documento no corresponde a la clasificación actual de la licencia.',
        );
      }
      const previous = request.documents?.find(
        (item) => item.code === document.code,
      );
      const extension = this.extensionForMime(document.mimeType);
      const filePath = this.storageService.saveBase64File(
        document.base64,
        `leave-requests/${request.id}`,
        `${document.code}-${Date.now()}.${extension}`,
      );
      if (previous) {
        this.storageService.deleteFile(previous.filePath);
        previous.originalName = document.name;
        previous.mimeType = document.mimeType;
        previous.filePath = filePath;
        await this.documentRepository.save(previous);
      } else {
        await this.documentRepository.save(
          this.documentRepository.create({
            leaveRequestId: request.id,
            code: document.code,
            originalName: document.name,
            mimeType: document.mimeType,
            filePath,
          }),
        );
      }
    }
    return this.withDocumentStatus(await this.getById(request.id));
  }

  async updateClassificationByHr(
    requesterId: string,
    id: string,
    dto: UpdateLeaveClassificationDto,
  ) {
    await this.assertHrAccess(requesterId);
    const reviewer = await this.resolveEmployee(requesterId);
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const request = await runner.manager
        .createQueryBuilder(LeaveRequest, 'request')
        .setLock('pessimistic_write')
        .where('request.id = :id', { id })
        .getOne();
      if (!request)
        throw new NotFoundException('Solicitud de licencia no encontrada.');
      if (
        request.hrStatus !== LeaveRequestStatus.APPROVED ||
        request.status === LeaveRequestStatus.REJECTED
      ) {
        throw new BadRequestException(
          'Solo se puede corregir la clasificación de licencias aprobadas por RR. HH.',
        );
      }
      request.documents = await runner.manager.find(LeaveRequestDocument, {
        where: { leaveRequestId: request.id },
      });
      this.validateLegalRequest(
        {
          ...dto,
          startDate: request.startDate,
          endDate: request.endDate,
          reason: request.reason,
          documents: [],
        },
        request.businessDays,
        request.legalRegime,
      );
      if (request.vacationImpactApplied && request.type !== dto.type) {
        throw new BadRequestException(
          'Esta licencia ya modificó períodos de vacaciones; no es seguro cambiar su condición remunerada.',
        );
      }
      const previous = this.classificationSnapshot(request);
      request.type = dto.type;
      request.reasonType = dto.reasonType;
      request.relationship = dto.relationship || null;
      request.differentDomicile = Boolean(dto.differentDomicile);
      request.marriageType = dto.marriageType || null;
      this.assertDocumentsComplete(request);
      const current = this.classificationSnapshot(request);
      request.classificationHistory = [
        ...(request.classificationHistory || []),
        {
          changedAt: new Date().toISOString(),
          changedByEmployeeId: reviewer.id,
          correctionReason: dto.correctionReason.trim(),
          previous,
          current,
        },
      ];
      if (
        request.stage === LeaveRequestStage.COMPLETED &&
        request.status === LeaveRequestStatus.APPROVED &&
        request.type === LeaveRequestType.UNPAID &&
        !request.vacationImpactApplied
      ) {
        await this.applyUnpaidLeaveImpact(request, runner.manager);
      }
      await runner.manager.save(request);
      await runner.commitTransaction();
      return this.withDocumentStatus(await this.getById(id));
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async reviewByLiaison(
    requesterId: string,
    id: string,
    dto: ReviewLeaveRequestDto,
  ) {
    const reviewer = await this.resolveEmployee(requesterId);
    this.assertDecision(dto.status);
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: { employee: true, documents: true },
    });
    if (
      !request ||
      request.stage !== LeaveRequestStage.HR_REVIEW ||
      request.liaisonStatus !== 'PENDING'
    ) {
      throw new BadRequestException(
        'La licencia ya no está pendiente del enlace de RR. HH.',
      );
    }
    const liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.liaisonRegionalId || request.regionalId,
        'leaves',
      );
    if (!liaisons.some((item) => item.employee_id === reviewer.id))
      throw new ForbiddenException(
        'No tiene permiso para revisar esta licencia.',
      );
    if (dto.status === LeaveRequestStatus.APPROVED)
      this.assertDocumentsComplete(request);
    request.liaisonEmployeeId = reviewer.id;
    request.liaisonStatus = dto.status;
    request.liaisonObservation = dto.observation?.trim() || null;
    request.liaisonReviewedAt = new Date();
    if (dto.status === LeaveRequestStatus.REJECTED) {
      request.stage = LeaveRequestStage.COMPLETED;
      request.status = LeaveRequestStatus.REJECTED;
    }
    await this.requestRepository.save(request);
    await sendRequestNotification(
      request.employee.email,
      `Licencia ${request.requestNumber} revisada`,
      this.employeeName(request.employee),
      dto.status === LeaveRequestStatus.APPROVED
        ? 'El enlace regional de Recursos Humanos emitió revisión favorable. La solicitud continúa a RR. HH. central.'
        : 'El enlace regional de Recursos Humanos denegó su solicitud.',
      dto.observation ? [`Observación: ${dto.observation}`] : [],
    );
    await this.pushNotifications.sendToEmployee(
      request.employee.id,
      `Licencia ${request.requestNumber} revisada`,
      dto.status === LeaveRequestStatus.APPROVED
        ? 'El enlace de RR. HH. emitió revisión favorable.'
        : 'El enlace de RR. HH. denegó su solicitud.',
      '/leave-requests/history',
    );
    return this.getById(id);
  }

  private async prepareLiaisonReview(request: LeaveRequest) {
    let liaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.liaisonRegionalId || request.regionalId,
        'leaves',
      );
    if (!liaisons.length) {
      liaisons =
        await this.regionalManagerService.findMainOfficeHrLiaisonsByPermission(
          'leaves',
        );
    }
    request.liaisonReviewRequired = liaisons.length > 0;
    request.liaisonStatus = liaisons.length ? 'PENDING' : null;
    request.liaisonRegionalId = liaisons[0]?.regional_id || null;
  }

  async getDirectorAccess(requesterId: string) {
    const employee = await this.resolveEmployee(requesterId);
    const director = await this.getMainDirector();
    return {
      hasAccess: director.employee_id === employee.id,
      employeeId: employee.id,
      roleLabel:
        director.employee_id === employee.id ? 'Director General' : null,
    };
  }

  async reviewByHr(
    requesterId: string,
    id: string,
    dto: ReviewLeaveRequestDto,
  ) {
    await this.assertHrAccess(requesterId);
    const reviewer = await this.resolveEmployee(requesterId);
    this.assertDecision(dto.status);

    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const request = await runner.manager
        .createQueryBuilder(LeaveRequest, 'request')
        .setLock('pessimistic_write')
        .where('request.id = :id', { id })
        .getOne();
      if (!request)
        throw new NotFoundException('Solicitud de licencia no encontrada.');
      request.employee = await runner.manager.findOneByOrFail(Employee, {
        id: request.employeeId,
      });
      request.documents = await runner.manager.find(LeaveRequestDocument, {
        where: { leaveRequestId: request.id },
      });
      if (
        request.stage !== LeaveRequestStage.HR_REVIEW ||
        request.status !== LeaveRequestStatus.PENDING
      ) {
        throw new BadRequestException(
          'La solicitud ya no está pendiente de Recursos Humanos.',
        );
      }
      if (dto.status === LeaveRequestStatus.APPROVED)
        this.assertDocumentsComplete(request);

      request.hrEmployeeId = reviewer.id;
      request.hrStatus = dto.status;
      request.hrObservation = dto.observation?.trim() || null;
      request.hrReviewedAt = new Date();

      if (dto.status === LeaveRequestStatus.REJECTED) {
        request.stage = LeaveRequestStage.COMPLETED;
        request.status = LeaveRequestStatus.REJECTED;
      } else if (request.businessDays <= 3) {
        request.stage = LeaveRequestStage.COMPLETED;
        request.status = LeaveRequestStatus.APPROVED;
      } else {
        const director = await this.getMainDirector();
        if (director.employee_id === request.employeeId) {
          throw new BadRequestException(
            'El Director General no puede autorizar su propia licencia.',
          );
        }
        request.directorEmployeeId = director.employee_id;
        request.stage = LeaveRequestStage.DIRECTOR_REVIEW;
        request.status = LeaveRequestStatus.PENDING;
      }

      await runner.manager.save(request);
      await runner.commitTransaction();

      const completedRequest = await this.getById(request.id);
      await this.notifyAfterHrReview(completedRequest);
      return completedRequest;
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async reviewByDirector(
    requesterId: string,
    id: string,
    dto: ReviewLeaveRequestDto,
  ) {
    const director = await this.resolveEmployee(requesterId);
    await this.assertMainDirector(director.id);
    this.assertDecision(dto.status);

    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const request = await runner.manager
        .createQueryBuilder(LeaveRequest, 'request')
        .setLock('pessimistic_write')
        .where('request.id = :id', { id })
        .getOne();
      if (!request)
        throw new NotFoundException('Solicitud de licencia no encontrada.');
      request.employee = await runner.manager.findOneByOrFail(Employee, {
        id: request.employeeId,
      });
      request.documents = await runner.manager.find(LeaveRequestDocument, {
        where: { leaveRequestId: request.id },
      });
      if (
        request.stage !== LeaveRequestStage.DIRECTOR_REVIEW ||
        request.status !== LeaveRequestStatus.PENDING
      ) {
        throw new ForbiddenException(
          'No puede revisar esta solicitud de licencia.',
        );
      }
      // Conserva como responsable de la decisión al aprobador vigente.
      request.directorEmployeeId = director.id;
      if (dto.status === LeaveRequestStatus.APPROVED)
        this.assertDocumentsComplete(request);

      request.directorStatus = dto.status;
      request.directorObservation = dto.observation?.trim() || null;
      request.directorReviewedAt = new Date();
      request.stage = LeaveRequestStage.COMPLETED;
      request.status = dto.status;

      if (dto.status === LeaveRequestStatus.APPROVED) {
        await this.applyUnpaidLeaveImpact(request, runner.manager);
      }

      await runner.manager.save(request);
      await runner.commitTransaction();

      const completedRequest = await this.getById(request.id);
      await this.notifyFinalDecision(completedRequest);
      return completedRequest;
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async generatePdf(
    requesterId: string,
    id: string,
    destination: LeavePdfDestination,
  ) {
    const request = await this.getById(id);
    const employee = await this.resolveEmployee(requesterId);
    const isOwner = employee.id === request.employeeId;
    const isDirector = request.directorEmployeeId === employee.id;
    let isHr = false;
    try {
      await this.assertHrAccess(requesterId);
      isHr = true;
    } catch {}
    const activeLiaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.liaisonRegionalId || request.regionalId,
        'leaves',
      );
    const isLiaison = activeLiaisons.some(
      (item) => item.employee_id === employee.id,
    );

    if (!isOwner && !isDirector && !isHr && !isLiaison) {
      throw new ForbiddenException(
        'No tiene permiso para consultar este documento.',
      );
    }
    if (destination === 'FINAL') {
      if (
        request.stage !== LeaveRequestStage.COMPLETED ||
        request.status !== LeaveRequestStatus.APPROVED
      ) {
        throw new BadRequestException(
          'La resolución final aún no está disponible.',
        );
      }
    } else if (request.businessDays <= 3) {
      throw new BadRequestException(
        'Las licencias de tres días o menos no generan oficio para Dirección.',
      );
    } else if (request.hrStatus !== LeaveRequestStatus.APPROVED) {
      throw new BadRequestException(
        'El oficio para Dirección aún no está disponible.',
      );
    }

    return {
      requestNumber: request.requestNumber,
      filename:
        destination === 'FINAL'
          ? `resolucion-final-${request.requestNumber}.pdf`
          : `oficio-rrhh-direccion-${request.requestNumber}.pdf`,
      pdf: this.printerService.createPdf(
        buildLeaveRequestReport(request, destination),
      ),
    };
  }

  async getDocument(
    requesterId: string,
    requestId: string,
    documentId: string,
  ) {
    const request = await this.getById(requestId);
    const employee = await this.resolveEmployee(requesterId);
    const isAssignedManager =
      request.regionalManagerEmployeeId === employee.id ||
      request.areaManagerEmployeeId === employee.id;
    const isOwner = request.employeeId === employee.id;
    const isDirector = request.directorEmployeeId === employee.id;
    let isHr = false;
    try {
      await this.assertHrAccess(requesterId);
      isHr = true;
    } catch {}
    const activeLiaisons =
      await this.regionalManagerService.findActiveHrLiaisonsByPermission(
        request.regionalId,
        'leaves',
      );
    const isLiaison = activeLiaisons.some(
      (item) => item.employee_id === employee.id,
    );
    if (!isOwner && !isAssignedManager && !isDirector && !isHr && !isLiaison) {
      throw new ForbiddenException(
        'No tiene permiso para consultar este documento.',
      );
    }
    const document = request.documents?.find((item) => item.id === documentId);
    if (!document)
      throw new NotFoundException('Documento adjunto no encontrado.');
    return {
      ...document,
      absolutePath: this.storageService.getAbsolutePath(document.filePath),
    };
  }

  async getById(id: string) {
    const request = await this.requestRepository.findOne({
      where: { id },
      relations: {
        employee: { jobRecords: { position: true, modality: true } },
        area: true,
        regional: true,
        hrEmployee: true,
        directorEmployee: true,
        vacationImpacts: true,
        documents: true,
      },
    });
    if (!request)
      throw new NotFoundException('Solicitud de licencia no encontrada.');
    return request;
  }

  private async findOneForEmployee(id: string, requesterId: string) {
    const request = await this.getById(id);
    const employee = await this.resolveEmployee(requesterId);
    if (request.employeeId !== employee.id) throw new ForbiddenException();
    return request;
  }

  private async findInbox(
    query: ListLeaveRequestsDto,
    reviewer: 'HR' | 'DIRECTOR',
    directorId: string | null,
  ) {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 8, 1), 50);
    const builder = this.requestRepository
      .createQueryBuilder('request')
      .innerJoinAndSelect('request.employee', 'employee')
      .innerJoinAndSelect('request.area', 'area')
      .innerJoinAndSelect('request.regional', 'regional')
      .leftJoinAndSelect('request.documents', 'documents');

    if (reviewer === 'HR') {
      builder.andWhere(
        '(request.liaisonReviewRequired = false OR request.liaisonStatus = :liaisonApproved OR request.status <> :liaisonPending)',
        {
          liaisonApproved: LeaveRequestStatus.APPROVED,
          liaisonPending: LeaveRequestStatus.PENDING,
        },
      );
    }

    if (directorId)
      builder.andWhere('request.directorEmployeeId = :directorId', {
        directorId,
      });
    this.applyInboxStatus(builder, query.status || 'pending', reviewer);

    if (query.search?.trim()) {
      const search = `%${query.search.trim().toLowerCase()}%`;
      builder.andWhere(
        new Brackets((qb) => {
          qb.where('LOWER(request.requestNumber) LIKE :search', { search })
            .orWhere('LOWER(employee.firstName) LIKE :search', { search })
            .orWhere('LOWER(employee.lastName) LIKE :search', { search })
            .orWhere('LOWER(area.name) LIKE :search', { search });
        }),
      );
    }
    builder.orderBy('request.createdAt', 'DESC');
    const [data, total] = await builder
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const scope = this.requestRepository.createQueryBuilder('request');
    if (reviewer === 'HR') {
      scope.andWhere(
        '(request.liaisonReviewRequired = false OR request.liaisonStatus = :liaisonApproved OR request.status <> :liaisonPending)',
        {
          liaisonApproved: LeaveRequestStatus.APPROVED,
          liaisonPending: LeaveRequestStatus.PENDING,
        },
      );
    }
    if (directorId)
      scope.where('request.directorEmployeeId = :directorId', { directorId });
    const pendingStageForReviewer =
      reviewer === 'HR'
        ? LeaveRequestStage.HR_REVIEW
        : LeaveRequestStage.DIRECTOR_REVIEW;
    const [pending, approved, rejected, directorPending, completed] =
      await Promise.all([
        scope
          .clone()
          .andWhere(
            reviewer === 'HR'
              ? 'request.hrStatus = :pending'
              : 'request.directorStatus = :pending',
            { pending: LeaveRequestStatus.PENDING },
          )
          .andWhere('request.stage = :stage', {
            stage: pendingStageForReviewer,
          })
          .getCount(),
        scope
          .clone()
          .andWhere(
            reviewer === 'HR'
              ? 'request.hrStatus = :approved'
              : 'request.directorStatus = :approved',
            { approved: LeaveRequestStatus.APPROVED },
          )
          .getCount(),
        scope
          .clone()
          .andWhere(
            reviewer === 'HR'
              ? 'request.hrStatus = :rejected'
              : 'request.directorStatus = :rejected',
            { rejected: LeaveRequestStatus.REJECTED },
          )
          .getCount(),
        scope
          .clone()
          .andWhere('request.stage = :directorStage', {
            directorStage: LeaveRequestStage.DIRECTOR_REVIEW,
          })
          .getCount(),
        scope
          .clone()
          .andWhere('request.stage = :completedStage', {
            completedStage: LeaveRequestStage.COMPLETED,
          })
          .getCount(),
      ]);
    return {
      data: data.map((request) => this.withDocumentStatus(request)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      stats: {
        pending,
        approved,
        rejected,
        directorPending,
        completed,
        total: await scope.clone().getCount(),
      },
    };
  }

  private applyInboxStatus(
    builder: any,
    status: string,
    reviewer: 'HR' | 'DIRECTOR',
  ) {
    const statusColumn =
      reviewer === 'HR' ? 'request.hrStatus' : 'request.directorStatus';
    const pendingStage =
      reviewer === 'HR'
        ? LeaveRequestStage.HR_REVIEW
        : LeaveRequestStage.DIRECTOR_REVIEW;
    if (status === 'pending')
      return builder
        .andWhere(`${statusColumn} = :filterStatus`, {
          filterStatus: LeaveRequestStatus.PENDING,
        })
        .andWhere('request.stage = :pendingStage', { pendingStage });
    if (status === 'approved')
      return builder.andWhere(`${statusColumn} = :filterStatus`, {
        filterStatus: LeaveRequestStatus.APPROVED,
      });
    if (status === 'rejected')
      return builder.andWhere(`${statusColumn} = :filterStatus`, {
        filterStatus: LeaveRequestStatus.REJECTED,
      });
    return builder;
  }

  private async applyUnpaidLeaveImpact(request: LeaveRequest, manager: any) {
    if (
      request.type !== LeaveRequestType.UNPAID ||
      request.vacationImpactApplied
    )
      return;

    await manager.insert(EmployeeUnpaidLeave, {
      employeeId: request.employeeId,
      startDate: request.startDate,
      endDate: request.endDate,
      days: request.businessDays,
      observation: `Licencia ${request.requestNumber}: ${request.reason}`,
    });

    const periods = await manager.find(EmployeeVacationPeriod, {
      where: {
        employeeId: request.employeeId,
        status: In([
          VacationPeriodStatus.AVAILABLE,
          VacationPeriodStatus.PENDING,
        ]),
      },
      order: { periodNumber: 'ASC' },
    });
    const firstIndex = periods.findIndex(
      (period: EmployeeVacationPeriod) =>
        request.startDate <= period.accreditationDate &&
        request.endDate >= period.startDate,
    );

    if (firstIndex >= 0) {
      for (const period of periods.slice(firstIndex)) {
        const oldEndDate = period.endDate;
        const oldAccreditationDate = period.accreditationDate;
        period.endDate = this.addCalendarDays(oldEndDate, request.businessDays);
        period.accreditationDate = this.addCalendarDays(
          oldAccreditationDate,
          request.businessDays,
        );
        await manager.save(EmployeeVacationPeriod, period);
        await manager.insert(LeaveVacationImpact, {
          leaveRequestId: request.id,
          vacationPeriodId: period.id,
          oldEndDate,
          newEndDate: period.endDate,
          oldAccreditationDate,
          newAccreditationDate: period.accreditationDate,
          shiftDays: request.businessDays,
        });
      }
    }
    request.vacationImpactApplied = true;
    request.vacationImpactAppliedAt = new Date();
  }

  private validateLegalRequest(
    dto: CreateLeaveRequestDto,
    businessDays: number,
    legalRegime: LeaveLegalRegime = LeaveLegalRegime.AGREEMENT,
  ) {
    const definition = catalogForRegime(legalRegime).find(
      (item) => item.value === dto.reasonType,
    );
    if (!definition) {
      throw new BadRequestException(
        'El fundamento legal seleccionado no aplica al tipo de contratación del empleado.',
      );
    }
    if (dto.reasonType === LeaveReasonType.DEATH) {
      if (dto.relationship === LeaveRelationship.SELF) {
        throw new BadRequestException(
          'El parentesco "El empleado" no aplica para una licencia por fallecimiento.',
        );
      }
      const maximum = dto.differentDomicile ? 9 : 5;
      if (businessDays > maximum)
        throw new BadRequestException(
          `La licencia por fallecimiento permite hasta ${maximum} días hábiles.`,
        );
    }
    if (dto.reasonType === LeaveReasonType.EXTENDED_DEATH && businessDays > 3) {
      throw new BadRequestException(
        'La licencia por duelo de parentesco extendido permite hasta 3 días hábiles.',
      );
    }
    if (dto.reasonType === LeaveReasonType.MARRIAGE) {
      const maximum = legalRegime === LeaveLegalRegime.CONTRACT
        ? 6
        : dto.marriageType === LeaveMarriageType.FIRST ? 6 : 3;
      if (businessDays > maximum) {
        throw new BadRequestException(
          `La licencia por matrimonio permite hasta ${maximum} días hábiles para ${dto.marriageType === LeaveMarriageType.FIRST ? 'primeras nupcias' : 'segundas o posteriores nupcias'}.`,
        );
      }
    }
    if (
      legalRegime === LeaveLegalRegime.CONTRACT &&
      [LeaveReasonType.CALAMITY, LeaveReasonType.FAMILY_CARE].includes(dto.reasonType) &&
      businessDays > 30
    ) {
      throw new BadRequestException(
        'Esta licencia permite hasta 8 días hábiles y, en casos calificados, hasta 30 días.',
      );
    }

    if (dto.reasonType === LeaveReasonType.PERSONAL) {
      if (dto.type !== LeaveRequestType.UNPAID) {
        throw new BadRequestException(
          'La licencia por asuntos personales debe ser sin goce de sueldo.',
        );
      }
    } else if (dto.type !== LeaveRequestType.PAID) {
      throw new BadRequestException(
        'El tipo de licencia seleccionado debe ser con goce de sueldo.',
      );
    }
    this.validateDocuments(dto.documents || []);
  }

  private validateDocuments(documents: CreateLeaveRequestDto['documents']) {
    for (const document of documents) {
      if (
        !['application/pdf', 'image/jpeg', 'image/png'].includes(
          document.mimeType,
        )
      ) {
        throw new BadRequestException(
          'Los documentos deben ser PDF, JPG o PNG.',
        );
      }
      const payload = document.base64.split(',').pop() || '';
      if (Buffer.byteLength(payload, 'base64') > 10 * 1024 * 1024) {
        throw new BadRequestException(
          'Cada documento debe pesar 10 MB o menos.',
        );
      }
    }
  }

  private classificationSnapshot(request: LeaveRequest) {
    return {
      type: request.type,
      reasonType: request.reasonType,
      relationship: request.relationship,
      differentDomicile: request.differentDomicile,
      marriageType: request.marriageType,
      startDate: request.startDate,
      endDate: request.endDate,
      businessDays: request.businessDays,
    };
  }

  private requiredDocumentCodes(
    reasonType: LeaveReasonType,
    relationship?: LeaveRelationship | null,
  ) {
    if (
      [LeaveReasonType.DEATH, LeaveReasonType.EXTENDED_DEATH].includes(
        reasonType,
      )
    )
      return ['DEATH_CERTIFICATE', 'BIRTH_CERTIFICATE'];
    if (
      [LeaveReasonType.IHSS, LeaveReasonType.FAMILY_CARE].includes(reasonType)
    )
      return relationship === LeaveRelationship.SELF
        ? ['IHSS_CERTIFICATE']
        : ['IHSS_CERTIFICATE', 'BIRTH_CERTIFICATE'];
    return ['SUPPORT_DOCUMENT'];
  }

  private withDocumentStatus(request: LeaveRequest) {
    const requiredDocumentCodes = this.requiredDocumentCodes(
      request.reasonType,
      request.relationship,
    );
    const received = new Set(
      (request.documents || []).map((item) => item.code),
    );
    const missingDocumentCodes = requiredDocumentCodes.filter(
      (code) => !received.has(code),
    );
    return {
      ...request,
      requiredDocumentCodes,
      missingDocumentCodes,
      documentsComplete: missingDocumentCodes.length === 0,
      canCompleteDocuments:
        request.status === LeaveRequestStatus.PENDING &&
        request.stage !== LeaveRequestStage.COMPLETED,
    };
  }

  private assertDocumentsComplete(request: LeaveRequest) {
    const status = this.withDocumentStatus(request);
    if (!status.documentsComplete)
      throw new BadRequestException(
        'El empleado debe completar los documentos de respaldo antes de aprobar la licencia.',
      );
  }

  private extensionForMime(mimeType: string) {
    return mimeType === 'application/pdf'
      ? 'pdf'
      : mimeType === 'image/png'
        ? 'png'
        : 'jpg';
  }

  private async countBusinessDays(startDate: string, endDate: string) {
    const holidays = await this.holidayRepository
      .createQueryBuilder('holiday')
      .select('holiday.date', 'date')
      .where('holiday.is_active = true')
      .andWhere('holiday.date BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      })
      .getRawMany<{ date: string }>();
    const holidayDates = new Set(
      holidays.map((item) => String(item.date).slice(0, 10)),
    );
    let count = 0;
    for (
      let date = this.dateAtNoon(startDate);
      date <= this.dateAtNoon(endDate);
      date.setDate(date.getDate() + 1)
    ) {
      const iso = this.serializeDate(date);
      if (date.getDay() !== 0 && date.getDay() !== 6 && !holidayDates.has(iso))
        count += 1;
    }
    return count;
  }

  private minimumRetroactiveDate() {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - 10);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private async resolveEmployee(requesterId: string) {
    const user = await this.userRepository.findOne({
      where: { id: requesterId },
      relations: { employee: { regional: true, jobRecords: { area: true, modality: true } } },
    });
    if (!user?.employee)
      throw new NotFoundException(
        'No se encontró el empleado del usuario autenticado.',
      );
    return user.employee;
  }

  private async assertHrAccess(requesterId: string) {
    const count = await this.roleUserRepository
      .createQueryBuilder('permission')
      .innerJoin('permission.components', 'component')
      .where('permission.user_id = :requesterId', { requesterId })
      .andWhere('component.description = :description', {
        description: 'Licencias',
      })
      .getCount();
    if (!count)
      throw new ForbiddenException(
        'No tiene permiso para administrar licencias.',
      );
  }

  private async getMainDirector() {
    const main = await this.regionalManagerService.getLeaveFinalApprover();
    return {
      employee_id: main.employeeId,
      employee: {
        email: main.employeeEmail,
        firstName: main.employeeName,
      } as Employee,
    };
  }

  private async assertMainDirector(employeeId: string) {
    const director = await this.getMainDirector();
    if (director.employee_id !== employeeId)
      throw new ForbiddenException('Acceso exclusivo del Director General.');
  }

  private async notifyAfterHrReview(request: LeaveRequest) {
    if (
      request.hrStatus === LeaveRequestStatus.REJECTED ||
      request.businessDays <= 3
    ) {
      return this.notifyFinalDecision(request);
    }
    const director = await this.getMainDirector();
    await Promise.all([
      sendRequestNotification(
        request.employee.email,
        `${request.requestNumber} aprobada por RR. HH.`,
        this.employeeName(request.employee),
        'Recursos Humanos aprobó su licencia de más de tres días laborales. Ahora está pendiente de la decisión del Director General.',
      ),
      sendRequestNotification(
        director.employee.email,
        `Licencia ${request.requestNumber} pendiente`,
        this.employeeName(director.employee),
        'Tiene una solicitud de licencia de cuatro o más días laborales pendiente de revisión por Dirección General.',
        [
          `Empleado: ${this.employeeName(request.employee)}`,
          `Días laborales: ${request.businessDays}`,
        ],
        'https://sigerh.senasa.gob.hn/leave-director-requests/pending',
      ),
    ]);
  }

  private async notifyFinalDecision(request: LeaveRequest) {
    const attachments: Array<{
      filename: string;
      content: Buffer;
      contentType: string;
    }> = [];
    // PdfPrinter shares font state: serialize creation so attachments cannot corrupt each other.
    if (request.status === LeaveRequestStatus.APPROVED) {
      for (const destination of finalLeaveDocumentKinds(request.businessDays)) {
        attachments.push({
          filename:
            destination === 'FINAL'
              ? `resolucion-final-${request.requestNumber}.pdf`
              : `oficio-rrhh-direccion-${request.requestNumber}.pdf`,
          content: await this.pdfStreamToBuffer(
            this.printerService.createPdf(
              buildLeaveRequestReport(request, destination),
            ),
          ),
          contentType: 'application/pdf',
        });
      }
    }
    await sendRequestNotification(
      request.employee.email,
      `Licencia ${request.requestNumber} ${request.status === LeaveRequestStatus.APPROVED ? 'aprobada' : 'denegada'}`,
      this.employeeName(request.employee),
      request.status === LeaveRequestStatus.APPROVED
        ? 'Su solicitud de licencia fue aprobada definitivamente.'
        : 'Su solicitud de licencia fue denegada.',
      [request.directorObservation || request.hrObservation].filter(
        Boolean,
      ) as string[],
      'https://sigerh.senasa.gob.hn/leave-requests/history',
      attachments,
    );
    await this.pushNotifications.sendToEmployee(
      request.employee.id,
      `Licencia ${request.requestNumber} ${request.status === LeaveRequestStatus.APPROVED ? 'aprobada' : 'denegada'}`,
      request.status === LeaveRequestStatus.APPROVED
        ? 'Su solicitud fue aprobada definitivamente.'
        : 'Su solicitud fue denegada.',
      '/leave-requests/history',
    );
  }

  private assertDecision(status: LeaveRequestStatus) {
    if (
      ![LeaveRequestStatus.APPROVED, LeaveRequestStatus.REJECTED].includes(
        status,
      )
    )
      throw new BadRequestException('Solo puede aprobar o denegar.');
  }

  private employeeName(employee: Employee) {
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

  private normalizeDate(value: string) {
    const normalized = String(value || '').slice(0, 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(normalized) ||
      Number.isNaN(this.dateAtNoon(normalized).getTime())
    )
      throw new BadRequestException('Fecha inválida.');
    return normalized;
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

  private dateAtNoon(value: string) {
    return new Date(`${value}T12:00:00`);
  }
  private serializeDate(value: Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  private addCalendarDays(value: string, days: number) {
    const date = this.dateAtNoon(value);
    date.setDate(date.getDate() + days);
    return this.serializeDate(date);
  }
}
