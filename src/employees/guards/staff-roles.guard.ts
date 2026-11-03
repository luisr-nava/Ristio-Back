import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Employee, EmployeeRole } from '../entities/employee.entity.js';

export const STAFF_ROLES_KEY = 'staff_roles';
export const StaffRoles = (...roles: EmployeeRole[]) =>
  SetMetadata(STAFF_ROLES_KEY, roles);

@Injectable()
export class StaffRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<EmployeeRole[]>(
      STAFF_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!roles?.length) return true;

    const employee = context.switchToHttp().getRequest().staff
      ?.employee as Employee | undefined;
    if (!employee) {
      throw new UnauthorizedException('Sesión de empleado inválida o vencida.');
    }
    if (!roles.includes(employee.role)) {
      throw new ForbiddenException({
        code: 'STAFF_ACCESS_DENIED',
        message: 'No tenés permisos para realizar esta operación.',
      });
    }
    return true;
  }
}
