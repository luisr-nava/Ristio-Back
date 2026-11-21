import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { ReservationsService } from './reservations.service.js';

type AvailabilityLocation = Pick<
  ServiceLocation,
  'id' | 'name' | 'capacity' | 'isEnabled'
> & {
  floor: {
    id: string;
    name: string;
  };
};

function createTable(
  id: string,
  options: Partial<AvailabilityLocation> = {},
): AvailabilityLocation {
  return {
    id,
    name: `Mesa ${id}`,
    capacity: 4,
    isEnabled: true,
    floor: { id: 'floor-1', name: 'Salón principal' },
    ...options,
  };
}

function createPositionedTable(
  id: string,
  positionX: number,
  positionY: number,
): ServiceLocation {
  return {
    id,
    positionX,
    positionY,
    width: 100,
    height: 100,
    rotation: 0,
  } as ServiceLocation;
}

describe('ReservationsService availability', () => {
  it('identifies free, conflicting, disabled and insufficient-capacity tables', async () => {
    const locations = [
      createTable('available'),
      createTable('conflicting'),
      createTable('disabled', { isEnabled: false }),
      createTable('small', { capacity: 2 }),
    ];
    const conflictPredicates: string[] = [];
    let conflictGroupBy = '';

    const locationsQuery = {
      innerJoinAndSelect: () => locationsQuery,
      where: () => locationsQuery,
      andWhere: () => locationsQuery,
      orderBy: () => locationsQuery,
      addOrderBy: () => locationsQuery,
      skip: () => locationsQuery,
      take: () => locationsQuery,
      getManyAndCount: async () =>
        [locations, locations.length] as unknown as [ServiceLocation[], number],
    };
    const conflictsQuery = {
      innerJoin: () => conflictsQuery,
      select: () => conflictsQuery,
      where: (predicate: string) => {
        conflictPredicates.push(predicate);
        return conflictsQuery;
      },
      andWhere: (predicate: string) => {
        conflictPredicates.push(predicate);
        return conflictsQuery;
      },
      groupBy: (column: string) => {
        conflictGroupBy = column;
        return conflictsQuery;
      },
      getRawMany: async () => [{ serviceLocationId: 'conflicting' }],
    };
    const dataSource = {
      getRepository: (entity: unknown) =>
        entity === ServiceLocation
          ? { createQueryBuilder: () => locationsQuery }
          : entity === Restaurant
            ? {
                findOneBy: async () => ({
                  openingHours: [],
                  timezone: 'America/Argentina/Buenos_Aires',
                }),
              }
            : { createQueryBuilder: () => conflictsQuery },
    } as unknown as DataSource;
    const service = new ReservationsService(dataSource);

    const result = await service.availability('restaurant-1', {
      startAt: '2026-11-10T20:00:00-03:00',
      endAt: '2026-11-10T22:00:00-03:00',
      partySize: 4,
    });

    expect(result.data).toEqual([
      {
        id: 'available',
        name: 'Mesa available',
        floor: { id: 'floor-1', name: 'Salón principal' },
        capacity: 4,
        isAvailable: true,
        unavailableReason: null,
      },
      {
        id: 'conflicting',
        name: 'Mesa conflicting',
        floor: { id: 'floor-1', name: 'Salón principal' },
        capacity: 4,
        isAvailable: false,
        unavailableReason: 'RESERVATION_CONFLICT',
      },
      {
        id: 'disabled',
        name: 'Mesa disabled',
        floor: { id: 'floor-1', name: 'Salón principal' },
        capacity: 4,
        isAvailable: false,
        unavailableReason: 'TABLE_DISABLED',
      },
      {
        id: 'small',
        name: 'Mesa small',
        floor: { id: 'floor-1', name: 'Salón principal' },
        capacity: 2,
        isAvailable: false,
        unavailableReason: 'CAPACITY_INSUFFICIENT',
      },
    ]);
    expect(conflictPredicates).toContain('reservation.startAt < :endAt');
    expect(conflictPredicates).toContain('reservation.endAt > :startAt');
    expect(conflictGroupBy).toBe('reservationLocation.serviceLocationId');

    const combinedResult = await service.availability('restaurant-1', {
      startAt: '2026-11-10T20:00:00-03:00',
      endAt: '2026-11-10T22:00:00-03:00',
      partySize: 6,
      allowCombining: true,
    });

    expect(combinedResult.data).toMatchObject([
      { id: 'available', isAvailable: true, unavailableReason: null },
      {
        id: 'conflicting',
        isAvailable: false,
        unavailableReason: 'RESERVATION_CONFLICT',
      },
      {
        id: 'disabled',
        isAvailable: false,
        unavailableReason: 'TABLE_DISABLED',
      },
      { id: 'small', isAvailable: true, unavailableReason: null },
    ]);
  });

  it('accepts connected table sets and rejects tables joined only by a corner', () => {
    const service = new ReservationsService({} as DataSource) as unknown as {
      assertTableSetGeometry(tables: ServiceLocation[]): void;
    };

    expect(() =>
      service.assertTableSetGeometry([createPositionedTable('table-1', 0, 0)]),
    ).not.toThrow();
    expect(() =>
      service.assertTableSetGeometry([
        createPositionedTable('table-1', 0, 0),
        createPositionedTable('table-2', 100, 0),
        createPositionedTable('table-3', 200, 0),
      ]),
    ).not.toThrow();
    expect(() =>
      service.assertTableSetGeometry([
        createPositionedTable('table-1', 0, 0),
        createPositionedTable('table-2', 100, 100),
      ]),
    ).toThrow('Las mesas deben formar un conjunto conectado.');
  });

  it('applies local lunch and overnight shifts while preserving unconfigured restaurants', () => {
    const service = new ReservationsService({} as DataSource) as unknown as {
      isReservationWithinShift(
        restaurant: Restaurant,
        startAt: Date,
        endAt: Date,
      ): boolean;
    };
    const restaurant = {
      timezone: 'America/Argentina/Buenos_Aires',
      openingHours: [
        {
          day: 'MONDAY',
          periods: [
            {
              id: 'lunch',
              name: 'Almuerzo',
              start: '12:00',
              end: '16:00',
              isEnabled: true,
            },
          ],
        },
        {
          day: 'FRIDAY',
          periods: [
            {
              id: 'dinner',
              name: 'Cena',
              start: '20:00',
              end: '01:00',
              isEnabled: true,
            },
          ],
        },
        { day: 'TUESDAY', periods: [] },
        { day: 'WEDNESDAY', periods: [] },
        { day: 'THURSDAY', periods: [] },
        { day: 'SATURDAY', periods: [] },
        { day: 'SUNDAY', periods: [] },
      ],
    } as Restaurant;

    expect(
      service.isReservationWithinShift(
        restaurant,
        new Date('2026-11-09T15:00:00-03:00'),
        new Date('2026-11-09T16:00:00-03:00'),
      ),
    ).toBe(true);
    expect(
      service.isReservationWithinShift(
        restaurant,
        new Date('2026-11-09T15:30:00-03:00'),
        new Date('2026-11-09T16:01:00-03:00'),
      ),
    ).toBe(false);
    expect(
      service.isReservationWithinShift(
        restaurant,
        new Date('2026-11-10T12:00:00-03:00'),
        new Date('2026-11-10T13:00:00-03:00'),
      ),
    ).toBe(false);
    expect(
      service.isReservationWithinShift(
        restaurant,
        new Date('2026-11-14T00:30:00-03:00'),
        new Date('2026-11-14T01:00:00-03:00'),
      ),
    ).toBe(true);
    expect(
      service.isReservationWithinShift(
        {
          timezone: 'America/Argentina/Buenos_Aires',
          openingHours: [],
        } as Restaurant,
        new Date('2026-11-10T02:00:00-03:00'),
        new Date('2026-11-10T03:00:00-03:00'),
      ),
    ).toBe(true);
    expect(
      service.isReservationWithinShift(
        {
          timezone: 'America/New_York',
          openingHours: [
            {
              day: 'SUNDAY',
              periods: [
                {
                  id: 'disabled-shift',
                  name: 'Deshabilitado',
                  start: '10:00',
                  end: '14:00',
                  isEnabled: false,
                },
              ],
            },
            { day: 'MONDAY', periods: [] },
            { day: 'TUESDAY', periods: [] },
            { day: 'WEDNESDAY', periods: [] },
            { day: 'THURSDAY', periods: [] },
            { day: 'FRIDAY', periods: [] },
            { day: 'SATURDAY', periods: [] },
          ],
        } as Restaurant,
        new Date('2026-11-08T12:00:00-05:00'),
        new Date('2026-11-08T13:00:00-05:00'),
      ),
    ).toBe(false);
  });

  it('keeps the longer overlapping opening period available at 15:00', () => {
    const service = new ReservationsService({} as DataSource) as unknown as {
      isReservationWithinShift(
        restaurant: Restaurant,
        startAt: Date,
        endAt: Date,
      ): boolean;
    };
    const restaurant = {
      timezone: 'America/Argentina/Buenos_Aires',
      openingHours: [
        {
          day: 'MONDAY',
          periods: [
            { start: '09:00', end: '18:00', isEnabled: true },
            { start: '09:00', end: '12:00', isEnabled: true },
          ],
        },
        { day: 'TUESDAY', periods: [] },
        { day: 'WEDNESDAY', periods: [] },
        { day: 'THURSDAY', periods: [] },
        { day: 'FRIDAY', periods: [] },
        { day: 'SATURDAY', periods: [] },
        { day: 'SUNDAY', periods: [] },
      ],
    } as Restaurant;

    expect(
      service.isReservationWithinShift(
        restaurant,
        new Date('2026-11-09T15:00:00-03:00'),
        new Date('2026-11-09T16:00:00-03:00'),
      ),
    ).toBe(true);
  });
});
