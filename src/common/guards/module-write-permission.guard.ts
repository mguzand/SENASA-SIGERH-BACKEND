import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class ModuleWritePermissionGuard implements CanActivate {
  constructor(private readonly dataSource: DataSource) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const method = String(request.method || '').toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;

    const component = String(request.headers['x-sigerh-component'] || '').trim();
    const userId = request.user?.id || request.user?.sub;
    if (!component || !userId) return true;

    const rows = await this.dataSource.query(
      `
        SELECT LOWER(COALESCE(system_role.code, permission.rol)) AS role_code
          FROM roles_user permission
          INNER JOIN components component
            ON component.components_id = permission.component_id
          LEFT JOIN system_roles system_role
            ON system_role.id = permission.system_role_id
         WHERE permission.user_id::text = $1::text
           AND LOWER(TRIM(component.description)) = LOWER(TRIM($2))
           AND component.visible = true
         LIMIT 1
      `,
      [String(userId), component],
    );

    const role = String(rows[0]?.role_code || '').toLowerCase();
    if (['consulta', 'consultar', 'readonly'].includes(role)) {
      throw new ForbiddenException(
        `Tu permiso en ${component} es únicamente de consulta.`,
      );
    }
    return true;
  }
}
