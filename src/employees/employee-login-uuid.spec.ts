import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { EmployeeLoginDto } from './dto/employee.dto.js';
import { EmployeesService } from './employees.service.js';

const restaurantOne = {
  id: '11111111-1111-4111-8111-111111111111',
  employeeLoginUuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Restaurante uno',
};
const restaurantTwo = {
  id: '22222222-2222-4222-8222-222222222222',
  employeeLoginUuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'Restaurante dos',
};

describe('EmployeesService login by employeeLoginUuid', () => {
  it('authenticates the employee belonging to the restaurant UUID when emails match', async () => {
    const passwordHash = await bcrypt.hash('contraseña-segura', 4);
    const employeeOne = {
      id: 'employee-one',
      restaurantId: restaurantOne.id,
      normalizedEmail: 'shared@example.com',
      passwordHash,
      isActive: true,
      deletedAt: null,
    };
    const employeeTwo = {
      id: 'employee-two',
      restaurantId: restaurantTwo.id,
      normalizedEmail: 'shared@example.com',
      passwordHash,
      isActive: true,
      deletedAt: null,
    };
    const employees = [employeeOne, employeeTwo];
    const employeeRepository = {
      findOne: vi.fn(async ({ where }) =>
        employees.find(
          (employee) =>
            employee.restaurantId === where.restaurantId &&
            employee.normalizedEmail === where.normalizedEmail,
        ),
      ),
    };
    const restaurantRepository = {
      findOneBy: vi.fn(async ({ employeeLoginUuid }) =>
        [restaurantOne, restaurantTwo].find(
          (restaurant) => restaurant.employeeLoginUuid === employeeLoginUuid,
        ),
      ),
    };
    const createStaffLoginSession = vi.fn().mockResolvedValue({
      refreshToken: 'refresh',
      response: { accessToken: 'access' },
    });
    const service = new EmployeesService(
      employeeRepository as never,
      {
        getRepository: (entity: unknown) =>
          entity === Restaurant ? restaurantRepository : undefined,
      } as never,
      { createStaffLoginSession } as never,
    );

    await service.login({
      employeeLoginUuid: restaurantTwo.employeeLoginUuid,
      email: ' shared@example.com ',
      password: 'contraseña-segura',
    });

    expect(employeeRepository.findOne).toHaveBeenCalledWith({
      where: {
        restaurantId: restaurantTwo.id,
        normalizedEmail: 'shared@example.com',
      },
    });
    expect(createStaffLoginSession).toHaveBeenCalledWith(
      employeeTwo,
      restaurantTwo,
    );
  });

  it('returns the operational invalid-credentials error for an unknown UUID', async () => {
    const employeeRepository = { findOne: vi.fn() };
    const service = new EmployeesService(
      employeeRepository as never,
      {
        getRepository: () => ({ findOneBy: vi.fn().mockResolvedValue(null) }),
      } as never,
      {} as never,
    );

    await expect(
      service.login({
        employeeLoginUuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        email: 'employee@example.com',
        password: 'contraseña-segura',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(employeeRepository.findOne).not.toHaveBeenCalled();
  });
});

describe('EmployeeLoginDto', () => {
  it('requires a UUID employeeLoginUuid and no longer accepts restaurantId', async () => {
    const missing = await validate(
      plainToInstance(EmployeeLoginDto, {
        email: 'employee@example.com',
        password: 'contraseña-segura',
      }),
    );
    const invalid = await validate(
      plainToInstance(EmployeeLoginDto, {
        employeeLoginUuid: 'not-a-uuid',
        email: 'employee@example.com',
        password: 'contraseña-segura',
      }),
    );

    expect(
      missing.some((error) => error.property === 'employeeLoginUuid'),
    ).toBe(true);
    expect(
      invalid.some((error) => error.property === 'employeeLoginUuid'),
    ).toBe(true);
  });
});
