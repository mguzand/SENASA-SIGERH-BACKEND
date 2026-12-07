import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AreaManagerRole } from './interfaces/area-manager-role.enum';
import { AreaManager } from './entities/area-manager.entity';
import { Brackets, DataSource, LessThanOrEqual, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { StorageService } from 'src/common/services/storage.service';
import { randomUUID } from 'crypto';
import { CreateAreaManagerDto } from './dto/create-area-manager.dto';
import { ListAreaManagersDto } from './dto/list-area-managers.dto';
import {
  parseDateOnly,
  serializeDateOnly,
} from 'src/common/utils/date-only.util';
import { RegionalManager } from './entities/regional-manager.entity';
import { RegionalManagerRole } from './interfaces/regional-manager-role.enum';

@Injectable()
export class AreaManagerService {
  constructor(
    @InjectRepository(AreaManager)
    private readonly areaManagerRepository: Repository<AreaManager>,
    @InjectRepository(RegionalManager)
    private readonly regionalManagerRepository: Repository<RegionalManager>,
    private readonly storageService: StorageService,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(params: ListAreaManagersDto) {
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 50);
    const type = params.type || 'all';

    const query = this.areaManagerRepository
      .createQueryBuilder('manager')
      .leftJoinAndSelect('manager.employee', 'employee')
      .leftJoinAndSelect('manager.area', 'area')
      .where('manager.role = :role', {
        role: AreaManagerRole.BOSS,
      })
      .andWhere('manager.is_active = :isActive', {
        isActive: true,
      });

    if (params.areaId?.trim()) {
      query.andWhere('manager.area_id = :areaId', {
        areaId: params.areaId.trim(),
      });
    }

    if (type === 'boss') {
      query.andWhere('manager.is_a_delegate = :isDelegate', {
        isDelegate: false,
      });
    }

    if (type === 'delegate') {
      query.andWhere('manager.is_a_delegate = :isDelegate', {
        isDelegate: true,
      });
    }

    if (params.search?.trim()) {
      const search = `%${params.search.trim().toLowerCase()}%`;

      query.andWhere(
        new Brackets((qb) => {
          qb.where('LOWER(employee.firstName) LIKE :search', { search });
          qb.orWhere("LOWER(COALESCE(employee.middleName, '')) LIKE :search", {
            search,
          });
          qb.orWhere('LOWER(employee.lastName) LIKE :search', { search });
          qb.orWhere(
            "LOWER(COALESCE(employee.secondLastName, '')) LIKE :search",
            {
              search,
            },
          );
          qb.orWhere(
            "LOWER(COALESCE(employee.biometric_id, '')) LIKE :search",
            { search },
          );
          qb.orWhere("LOWER(COALESCE(area.name, '')) LIKE :search", {
            search,
          });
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

    query.orderBy('area.name', 'ASC').addOrderBy('manager.created_at', 'DESC');

    const [records, total] = await query
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const statsBaseQuery = this.areaManagerRepository
      .createQueryBuilder('manager')
      .where('manager.role = :role', { role: AreaManagerRole.BOSS })
      .andWhere('manager.is_active = :isActive', { isActive: true });

    const [bossesActive, delegatesActive, areasRaw] = await Promise.all([
      statsBaseQuery
        .clone()
        .andWhere('manager.is_a_delegate = :isDelegate', { isDelegate: false })
        .getCount(),
      statsBaseQuery
        .clone()
        .andWhere('manager.is_a_delegate = :isDelegate', { isDelegate: true })
        .getCount(),
      statsBaseQuery
        .clone()
        .select('COUNT(DISTINCT manager.area_id)', 'total')
        .getRawOne(),
    ]);

    return {
      data: records.map((record) => {
        const employee = record.employee;
        const fullName = [
          employee?.firstName,
          employee?.middleName,
          employee?.lastName,
          employee?.secondLastName,
        ]
          .filter(Boolean)
          .join(' ');

        return {
          id: record.id,
          employeeId: employee?.id || null,
          employeeCode: employee?.biometric_id
            ? `EMP-${String(employee.biometric_id).padStart(4, '0')}`
            : employee?.id
              ? `EMP-${employee.id.slice(0, 4).toUpperCase()}`
              : 'EMP-0000',
          employeeName: fullName || 'Empleado sin nombre',
          employeeInitials: `${employee?.firstName?.[0] || ''}${
            employee?.lastName?.[0] || ''
          }`
            .toUpperCase()
            .trim(),
          employeeEmail: employee?.email || null,
          areaId: record.area_id,
          areaName: record.area?.name || 'Sin área',
          isDelegate: record.is_a_delegate,
          documentUrl: record.url_document,
          createdAt: record.created_at,
          assignmentStartDate: serializeDateOnly(record.assignment_start_date),
          assignmentEndDate: serializeDateOnly(record.assignment_end_date),
          delegationEndDate: serializeDateOnly(record.delegation_end_date),
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      stats: {
        totalRecords: bossesActive + delegatesActive,
        bossesActive,
        delegatesActive,
        areasWithManager: Number(areasRaw?.total || 0),
      },
    };
  }

  async create(dto: CreateAreaManagerDto) {
    if (dto.is_a_delegate && !dto.support_document_base64) {
      throw new BadRequestException(
        'Debe adjuntar un documento de respaldo para registrar un delegado',
      );
    }

    if (dto.is_a_delegate && !dto.delegation_end_date) {
      throw new BadRequestException(
        'Debe indicar hasta cuándo finaliza la delegación',
      );
    }

    const assignmentStartDate = parseDateOnly(dto.assignment_start_date);
    if (!assignmentStartDate) {
      throw new BadRequestException(
        'La fecha de inicio de la gestión no es válida',
      );
    }

    const delegationEndDate = dto.is_a_delegate
      ? parseDateOnly(dto.delegation_end_date) || null
      : null;

    if (dto.is_a_delegate && !delegationEndDate) {
      throw new BadRequestException(
        'La fecha de finalización de la delegación no es válida',
      );
    }

    if (
      delegationEndDate &&
      delegationEndDate.getTime() < assignmentStartDate.getTime()
    ) {
      throw new BadRequestException(
        'La fecha de finalización no puede ser anterior al inicio de la gestión',
      );
    }

    let filePath: string | null = null;

    try {
      if (dto.is_a_delegate && dto.support_document_base64) {
        const extension = (dto.extension || 'pdf')
          .replace('.', '')
          .toLowerCase();
        const fileName = `${randomUUID()}.${extension}`;
        filePath = this.storageService.saveBase64File(
          dto.support_document_base64,
          `area-managers/${dto.area_id}`,
          fileName,
        );
      }

      const activeRecords = await this.areaManagerRepository.find({
        where: {
          area_id: dto.area_id,
          role: AreaManagerRole.BOSS,
          is_active: true,
        },
        order: {
          created_at: 'DESC',
        },
      });

      const activeBoss =
        activeRecords.find((item) => !item.is_a_delegate) || null;
      const activeDelegate =
        activeRecords.find((item) => item.is_a_delegate) || null;

      let suspendedBossId: string | null = null;

      if (dto.is_a_delegate) {
        suspendedBossId =
          activeBoss?.id || activeDelegate?.suspended_boss_id || null;
      }

      if (activeRecords.length) {
        const previousEndDate = this.previousDate(assignmentStartDate);
        await this.areaManagerRepository.update(
          {
            area_id: dto.area_id,
            role: AreaManagerRole.BOSS,
            is_active: true,
          },
          {
            is_active: false,
            assignment_end_date: previousEndDate,
          },
        );
      }

      const manager = this.areaManagerRepository.create({
        area_id: dto.area_id,
        employee_id: dto.employee_id,
        role: AreaManagerRole.BOSS,
        is_a_delegate: dto.is_a_delegate,
        is_active: true,
        assignment_start_date: assignmentStartDate,
        assignment_end_date: null,
        url_document: filePath,
        delegation_end_date: delegationEndDate,
        suspended_boss_id: dto.is_a_delegate ? suspendedBossId : null,
      });

      const saved = await this.areaManagerRepository.save(manager);

      return this.areaManagerRepository.findOne({
        where: { id: saved.id },
        relations: ['employee', 'area'],
      });
    } catch (error) {
      if (filePath) {
        this.storageService.deleteFile(filePath);
      }

      throw error;
    }
  }

  async processExpiredDelegations() {
    const today = parseDateOnly(new Date()) || new Date();

    const expiredDelegates = await this.areaManagerRepository.find({
      where: {
        role: AreaManagerRole.BOSS,
        is_active: true,
        is_a_delegate: true,
        delegation_end_date: LessThanOrEqual(today),
      },
      order: {
        delegation_end_date: 'ASC',
        created_at: 'ASC',
      },
    });

    for (const delegate of expiredDelegates) {
      delegate.is_active = false;
      delegate.assignment_end_date =
        delegate.delegation_end_date || parseDateOnly(new Date());
      await this.areaManagerRepository.save(delegate);

      const suspendedBoss = delegate.suspended_boss_id
        ? await this.areaManagerRepository.findOne({
            where: {
              id: delegate.suspended_boss_id,
              area_id: delegate.area_id,
              is_a_delegate: false,
              role: AreaManagerRole.BOSS,
            },
          })
        : null;

      const bossToRestore =
        suspendedBoss ||
        (await this.areaManagerRepository.findOne({
          where: {
            area_id: delegate.area_id,
            role: AreaManagerRole.BOSS,
            is_a_delegate: false,
          },
          order: {
            updated_at: 'DESC',
            created_at: 'DESC',
          },
        }));

      if (bossToRestore) {
        bossToRestore.is_active = true;
        bossToRestore.assignment_start_date = parseDateOnly(new Date());
        bossToRestore.assignment_end_date = null;
        await this.areaManagerRepository.save(bossToRestore);
      }
    }

    return expiredDelegates.length;
  }

  async findAssignmentHistory(params: {
    scope?: string;
    search?: string;
    page?: string;
    limit?: string;
  }) {
    const allowedScopes = ['area', 'regional', 'hr-liaison', 'leave-approver'];
    const scope = allowedScopes.includes(params.scope || '')
      ? params.scope!
      : 'area';
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 50);
    const search = params.search?.trim().toLowerCase();

    if (scope === 'area') {
      const query = this.areaManagerRepository
        .createQueryBuilder('assignment')
        .leftJoinAndSelect('assignment.employee', 'employee')
        .leftJoinAndSelect('assignment.area', 'area')
        .where('assignment.role = :role', { role: AreaManagerRole.BOSS })
        .andWhere('assignment.is_active = false');
      this.applyAssignmentSearch(query, search, 'area');
      const [records, total] = await query
        .orderBy('assignment.assignment_end_date', 'DESC')
        .addOrderBy('assignment.created_at', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();
      return {
        data: records.map((record) => ({
          id: record.id,
          scope,
          employeeId: record.employee_id,
          employeeName: this.employeeName(record.employee),
          employeeCode: this.employeeCode(record.employee),
          assignmentName: record.area?.name || 'Sin área',
          roleLabel: record.is_a_delegate ? 'Delegado' : 'Jefe',
          assignmentStartDate: serializeDateOnly(record.assignment_start_date),
          assignmentEndDate: serializeDateOnly(record.assignment_end_date),
          documentUrl: record.url_document,
        })),
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      };
    }

    const role =
      scope === 'regional'
        ? RegionalManagerRole.REGIONAL_MANAGER
        : scope === 'hr-liaison'
          ? RegionalManagerRole.HR_LIAISON
          : RegionalManagerRole.LEAVE_FINAL_APPROVER;
    const query = this.regionalManagerRepository
      .createQueryBuilder('assignment')
      .leftJoinAndSelect('assignment.employee', 'employee')
      .leftJoinAndSelect('assignment.regional', 'regional')
      .where('assignment.role = :role', { role })
      .andWhere('assignment.is_active = false');
    this.applyAssignmentSearch(query, search, 'regional');
    const [records, total] = await query
      .orderBy('assignment.assignment_end_date', 'DESC')
      .addOrderBy('assignment.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      data: records.map((record) => ({
        id: record.id,
        scope,
        employeeId: record.employee_id,
        employeeName: this.employeeName(record.employee),
        employeeCode: this.employeeCode(record.employee),
        assignmentName: record.regional?.name || 'Sin regional',
        roleLabel:
          scope === 'regional'
            ? 'Jefe regional'
            : scope === 'hr-liaison'
              ? 'Enlace de RR. HH.'
              : 'Aprobador de licencias',
        assignmentStartDate: serializeDateOnly(record.assignment_start_date),
        assignmentEndDate: serializeDateOnly(record.assignment_end_date),
        documentUrl: null,
      })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async findAssignmentActivity(
    scope: string,
    id: string,
    params: {
      type?: string;
      from?: string;
      to?: string;
      page?: string;
      limit?: string;
    },
  ) {
    const isArea = scope === 'area';
    const assignment = isArea
      ? await this.areaManagerRepository.findOne({ where: { id } })
      : await this.regionalManagerRepository.findOne({ where: { id } });
    if (!assignment)
      throw new NotFoundException('Gestión histórica no encontrada');

    // Keep the history usable for legacy rows created before assignment periods
    // were introduced. Production databases may already have the columns through
    // schema synchronization while still containing rows that were never backfilled.
    const startDate =
      serializeDateOnly(assignment.assignment_start_date) ||
      serializeDateOnly(assignment.created_at) ||
      '1900-01-01';
    const endDate =
      serializeDateOnly(assignment.assignment_end_date) ||
      serializeDateOnly(assignment.updated_at) ||
      serializeDateOnly(new Date())!;
    const from =
      params.from && params.from > startDate ? params.from : startDate;
    const to = params.to && params.to < endDate ? params.to : endDate;
    const allowedTypes = ['all', 'vacation', 'exit-permit', 'leave'];
    const type = allowedTypes.includes(params.type || '')
      ? params.type!
      : 'all';
    const page = Math.max(Number(params.page) || 1, 1);
    const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 50);
    const values: unknown[] = [assignment.employee_id, from, to];
    const typeFilter = type === 'all' ? '' : `WHERE request_type = $4`;
    if (type !== 'all') values.push(type);

    const union = this.managerActivityUnionSql();
    const [count] = await this.dataSource.query(
      `WITH activity AS (${union}) SELECT COUNT(*)::int AS total FROM activity ${typeFilter}`,
      values,
    );
    values.push(limit, (page - 1) * limit);
    const rows = await this.dataSource.query(
      `WITH activity AS (${union})
       SELECT * FROM activity ${typeFilter}
       ORDER BY reviewed_at DESC, id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    const total = Number(count?.total || 0);
    return {
      assignment: { id, scope, startDate, endDate },
      data: rows,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  private managerActivityUnionSql() {
    return `
      SELECT request.id, 'vacation'::text AS request_type,
             request.start_date, request.end_date, review.reviewed_at,
             review.decision, review.observation, review.step,
             CONCAT_WS(' ', employee.first_name, employee.middle_name, employee.last_name, employee.second_last_name) AS employee_name,
             NULL::text AS request_number
        FROM vacation_requests request
        JOIN employees employee ON employee.id = request.employee_id
        CROSS JOIN LATERAL (VALUES
          (request.boss_employee_id, request.boss_reviewed_at, request.boss_status::text, request.boss_observation, 'Jefatura'),
          (request.regional_manager_employee_id, request.regional_reviewed_at, request.regional_status::text, request.regional_observation, 'Jefatura regional'),
          (request.liaison_employee_id, request.liaison_reviewed_at, request.liaison_status::text, request.liaison_observation, 'Enlace de RR. HH.'),
          (request.hr_employee_id, request.hr_reviewed_at, request.hr_status::text, request.hr_observation, 'Recursos Humanos')
        ) review(actor_id, reviewed_at, decision, observation, step)
       WHERE review.actor_id = $1 AND review.reviewed_at >= $2::date
         AND review.reviewed_at < ($3::date + INTERVAL '1 day')
      UNION ALL
      SELECT permit.id, 'exit-permit'::text, permit.exit_date, COALESCE(permit.end_date, permit.exit_date), review.reviewed_at,
             review.decision, review.observation, review.step,
             CONCAT_WS(' ', employee.first_name, employee.middle_name, employee.last_name, employee.second_last_name), NULL::text
        FROM employee_exit_permits permit
        JOIN employees employee ON employee.id = permit.employee_id
        CROSS JOIN LATERAL (VALUES
          (permit.boss_employee_id, permit.boss_reviewed_at, permit.boss_status::text, permit.boss_observation, 'Jefatura'),
          (permit.liaison_employee_id, permit.liaison_reviewed_at, permit.liaison_status::text, permit.liaison_observation, 'Enlace de RR. HH.'),
          (permit.hr_employee_id, permit.hr_reviewed_at, permit.hr_status::text, permit.hr_observation, 'Recursos Humanos')
        ) review(actor_id, reviewed_at, decision, observation, step)
       WHERE review.actor_id = $1 AND review.reviewed_at >= $2::date
         AND review.reviewed_at < ($3::date + INTERVAL '1 day')
      UNION ALL
      SELECT request.id, 'leave'::text, request.start_date, request.end_date, review.reviewed_at,
             review.decision, review.observation, review.step,
             CONCAT_WS(' ', employee.first_name, employee.middle_name, employee.last_name, employee.second_last_name), request.request_number
        FROM leave_requests request
        JOIN employees employee ON employee.id = request.employee_id
        CROSS JOIN LATERAL (VALUES
          (request.regional_manager_employee_id, request.regional_reviewed_at, request.regional_status::text, request.regional_observation, 'Jefatura regional'),
          (request.area_manager_employee_id, request.area_reviewed_at, request.area_status::text, request.area_observation, 'Jefatura de área'),
          (request.liaison_employee_id, request.liaison_reviewed_at, request.liaison_status::text, request.liaison_observation, 'Enlace de RR. HH.'),
          (request.hr_employee_id, request.hr_reviewed_at, request.hr_status::text, request.hr_observation, 'Recursos Humanos'),
          (request.director_employee_id, request.director_reviewed_at, request.director_status::text, request.director_observation, 'Resolución final')
        ) review(actor_id, reviewed_at, decision, observation, step)
       WHERE review.actor_id = $1 AND review.reviewed_at >= $2::date
         AND review.reviewed_at < ($3::date + INTERVAL '1 day')
    `;
  }

  private applyAssignmentSearch(
    query: any,
    search: string | undefined,
    place: string,
  ) {
    if (!search) return;
    const value = `%${search}%`;
    query.andWhere(
      `LOWER(CONCAT_WS(' ', employee.first_name, employee.middle_name, employee.last_name, employee.second_last_name, employee.biometric_id, ${place}.name)) LIKE :historySearch`,
      { historySearch: value },
    );
  }

  private employeeName(employee: any) {
    return [
      employee?.firstName,
      employee?.middleName,
      employee?.lastName,
      employee?.secondLastName,
    ]
      .filter(Boolean)
      .join(' ');
  }

  private employeeCode(employee: any) {
    return employee?.biometric_id
      ? `EMP-${String(employee.biometric_id).padStart(4, '0')}`
      : 'EMP-0000';
  }

  private previousDate(value: Date) {
    const date = new Date(value);
    date.setDate(date.getDate() - 1);
    return date;
  }

  async checkEmployeeAccess(areaId: string, employeeId: string) {
    const [manager, leaveFinalApprover] = await Promise.all([
      this.areaManagerRepository.findOne({
        where: {
          area_id: areaId,
          employee_id: employeeId,
          role: AreaManagerRole.BOSS,
          is_active: true,
        },
        relations: ['area'],
      }),
      this.regionalManagerRepository.findOne({
        where: {
          employee_id: employeeId,
          is_active: true,
          role: RegionalManagerRole.LEAVE_FINAL_APPROVER,
        },
        relations: { regional: true },
      }),
    ]);

    // Este rol es deliberadamente exclusivo: habilita la entrada al panel,
    // pero únicamente para tramitar licencias. No hereda las bandejas de
    // vacaciones o pases aunque exista una asignación regional histórica.
    if (leaveFinalApprover) {
      return {
        hasAccess: true,
        hasAreaManagementAccess: false,
        isDelegate: false,
        isRegionalManager: false,
        isLeaveFinalApprover: true,
        roleLabel: 'Aprobador de licencias',
        areaId,
        areaName: leaveFinalApprover.regional?.name || null,
      };
    }

    if (!manager) {
      const regionalManager = await this.regionalManagerRepository.findOne({
        where: {
          employee_id: employeeId,
          is_active: true,
          role: RegionalManagerRole.REGIONAL_MANAGER,
        },
        relations: { regional: true },
      });

      if (regionalManager) {
        return {
          hasAccess: true,
          hasAreaManagementAccess: true,
          isDelegate: false,
          isRegionalManager: true,
          isLeaveFinalApprover: Boolean(leaveFinalApprover),
          roleLabel: regionalManager.regional?.is_main_office
            ? 'Director General'
            : 'Jefe regional',
          areaId,
          areaName: regionalManager.regional?.name || null,
        };
      }

      return {
        hasAccess: false,
        hasAreaManagementAccess: false,
        isDelegate: false,
        isRegionalManager: false,
        isLeaveFinalApprover: false,
        roleLabel: null,
        areaId,
        areaName: null,
      };
    }

    return {
      hasAccess: true,
      hasAreaManagementAccess: true,
      isDelegate: manager.is_a_delegate,
      isRegionalManager: false,
      isLeaveFinalApprover: Boolean(leaveFinalApprover),
      roleLabel: manager.is_a_delegate ? 'Delegado' : 'Jefe',
      areaId: manager.area_id,
      areaName: manager.area?.name || null,
    };
  }

  async findActiveManagerByAreaAndRole(
    areaId: string,
    role: AreaManagerRole,
  ): Promise<AreaManager | null> {
    return this.areaManagerRepository.findOne({
      where: {
        area_id: areaId,
        role,
        is_active: true,
      },
    });
  }

  async findTypeEmployee(areaId: string, role: AreaManagerRole) {
    return this.areaManagerRepository
      .createQueryBuilder('area_manager')
      .innerJoinAndSelect('area_manager.employee', 'employee')
      .where(
        'area_manager.area_id = :area_id AND is_active = :is_active AND role = :role',
        {
          area_id: areaId,
          is_active: true,
          role,
        },
      )
      .getOne();
  }

  async findAreaIdsByEmployeeAndRole(
    employeeId: string,
    role: AreaManagerRole,
  ): Promise<string[]> {
    const results = await this.areaManagerRepository.find({
      where: {
        employee_id: employeeId,
        role,
        is_active: true,
      },
      select: ['area_id'],
    });

    return results.map((item) => item.area_id);
  }
}
