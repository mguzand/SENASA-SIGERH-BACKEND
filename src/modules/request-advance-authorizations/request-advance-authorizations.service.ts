import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Employee } from '../employees/entities/employee.entity';
import { CreateRequestAdvanceAuthorizationDto } from './dto/create-request-advance-authorization.dto';
import { AdvanceAuthorizationType, RequestAdvanceAuthorization } from './entities/request-advance-authorization.entity';

@Injectable()
export class RequestAdvanceAuthorizationsService {
  constructor(@InjectRepository(RequestAdvanceAuthorization) private readonly repo: Repository<RequestAdvanceAuthorization>, @InjectRepository(Employee) private readonly employees: Repository<Employee>, private readonly dataSource: DataSource) {}
  async create(dto: CreateRequestAdvanceAuthorizationDto, authorizerId: string) {
    if (!authorizerId) throw new ForbiddenException('No fue posible identificar al usuario de RR. HH.');
    const access = await this.dataSource.query(`SELECT 1 FROM users u INNER JOIN roles_user ru ON ru.user_id = u.id LEFT JOIN system_roles sr ON sr.id = ru.system_role_id INNER JOIN components c ON c.components_id = ru.component_id WHERE u.employee_id = $1 AND LOWER(c.description) IN ('teletrabajo','pases de salida','vacaciones','licencias') AND LOWER(COALESCE(sr.code, ru.rol)) IN ('admin','ingreso') LIMIT 1`, [authorizerId]);
    if (!access.length) throw new ForbiddenException('No tienes permiso para registrar autorizaciones.');
    if (dto.endDate < dto.startDate) throw new BadRequestException('La fecha final no puede ser anterior a la inicial.');
    if (!await this.employees.exist({ where: { id: dto.employeeId } })) throw new NotFoundException('Empleado no encontrado.');
    return this.repo.save(this.repo.create({ employeeId: dto.employeeId, authorizedByEmployeeId: authorizerId, requestType: dto.requestType, startDate: dto.startDate, endDate: dto.endDate, isActive: true, usedAt: null }));
  }
  async mine(employeeId: string, requestType: AdvanceAuthorizationType) {
    const ranges = await this.repo.find({ where: { employeeId, requestType, isActive: true }, order: { startDate: 'ASC' } });
    return { normalMinimumDate: this.minimumAdvanceDate(), ranges: ranges.map((item) => ({ id: item.id, startDate: item.startDate, endDate: item.endDate })) };
  }
  async requireIfNeeded(employeeId: string, requestType: AdvanceAuthorizationType, startDate: string, useAuthorization = true) {
    if (startDate >= this.minimumAdvanceDate()) return null;
    if (!useAuthorization) throw new BadRequestException('La fecha tiene más de 15 días de antigüedad. Activa la autorización de RR. HH. o selecciona una fecha más reciente.');
    const authorization = await this.repo.createQueryBuilder('item').where('item.employee_id = :employeeId', { employeeId }).andWhere('item.request_type = :requestType', { requestType }).andWhere('item.is_active = true').andWhere('item.start_date <= :startDate AND item.end_date >= :startDate', { startDate }).orderBy('item.created_at', 'DESC').getOne();
    if (!authorization) throw new BadRequestException('Solo pueden solicitarse fechas de hasta 15 días hacia atrás, salvo autorización previa de RR. HH.');
    return authorization;
  }
  async consume(item: RequestAdvanceAuthorization | null) { if (!item) return; item.isActive = false; item.usedAt = new Date(); await this.repo.save(item); }
  minimumAdvanceDate() { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() - 15); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
}
