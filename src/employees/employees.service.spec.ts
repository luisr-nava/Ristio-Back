import { describe, expect, it, vi } from 'vitest';

import { OPENING_HOUR_DAYS } from '../restaurants/entities/restaurant.entity.js';
import { EmployeesService } from './employees.service.js';

describe('EmployeesService employee shifts', () => {
  it('persists overlapping shifts for the same employee and day', async () => {
    const employee = {
      id: 'employee-id',
      restaurantId: 'restaurant-id',
      shifts: [],
    } as any;
    const repository = {
      findOneBy: vi.fn().mockResolvedValue(employee),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const service = new EmployeesService(
      repository as never,
      {} as never,
      {} as never,
    );
    const shifts = OPENING_HOUR_DAYS.map((day) => ({
      day,
      periods:
        day === 'MONDAY'
          ? [
              { start: '09:00', end: '18:00', isEnabled: true },
              { start: '09:00', end: '12:00', isEnabled: true },
            ]
          : [],
    }));

    const response = await service.updateShifts(
      'restaurant-id',
      'employee-id',
      {
        shifts,
      },
    );

    expect(repository.save).toHaveBeenCalledOnce();
    expect(response.shifts[0]?.periods).toHaveLength(2);
    expect(response.shifts[0]?.periods[0]?.end).toBe('18:00');
    expect(response.shifts[0]?.periods[1]?.end).toBe('12:00');
  });

  it('rejects an employee outside the session restaurant', async () => {
    const repository = {
      findOneBy: vi.fn().mockResolvedValue(null),
    };
    const service = new EmployeesService(
      repository as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.shifts('restaurant-id', 'foreign-employee-id'),
    ).rejects.toThrow('Empleado no encontrado.');
  });
});
