import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { OPENING_HOUR_DAYS } from './entities/restaurant.entity.js';
import { CreateRestaurantDto } from './dto/create-restaurant.dto.js';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto.js';
import { RestaurantsService } from './restaurants.service.js';

function completeOpeningHours() {
  return OPENING_HOUR_DAYS.map((day) => ({
    day,
    periods: [],
  }));
}

describe('RestaurantsService configuration validation', () => {
  it('includes the employee login UUID in the owner restaurant response', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const toResponse = service as unknown as {
      toResponse(restaurant: Record<string, unknown>): Record<string, unknown>;
    };

    const response = toResponse.toResponse({
      id: 'restaurant-id',
      employeeLoginUuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      openingHours: [],
    });

    expect(response.employeeLoginUuid).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
  });

  it('rejects unsupported currency codes through the update DTO', async () => {
    const dto = plainToInstance(UpdateRestaurantDto, { currency: 'ZZZ' });

    const errors = await validate(dto);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('currency');
  });

  it('rejects timezone in partial restaurant updates', async () => {
    const dto = plainToInstance(UpdateRestaurantDto, {
      timezone: 'America/New_York',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === 'timezone')).toBe(true);
  });

  it('rejects timezone in restaurant creation payloads', async () => {
    const dto = plainToInstance(CreateRestaurantDto, {
      restaurantName: 'Restaurante de prueba',
      country: 'AR',
      currency: 'ARS',
      timezone: 'UTC',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === 'timezone')).toBe(true);
  });

  it('allows overlapping opening-hours periods', () => {
    const openingHours = completeOpeningHours();
    openingHours[0] = {
      day: openingHours[0].day,
      periods: [
        { start: '09:00', end: '18:00' },
        { start: '09:00', end: '12:00' },
      ],
    };
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const validateUpdate = service as unknown as {
      validateUpdate(dto: UpdateRestaurantDto): void;
    };

    expect(() =>
      validateUpdate.validateUpdate({ openingHours } as UpdateRestaurantDto),
    ).not.toThrow();
  });

  it('rejects exact duplicate opening-hours periods on the same day', () => {
    const openingHours = completeOpeningHours();
    openingHours[1] = {
      day: openingHours[1].day,
      periods: [
        { start: '09:00', end: '18:00' },
        { start: '09:00', end: '18:00' },
      ],
    };
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const validateUpdate = service as unknown as {
      validateUpdate(dto: UpdateRestaurantDto): void;
    };

    expect(() =>
      validateUpdate.validateUpdate({ openingHours } as UpdateRestaurantDto),
    ).toThrow('No podés repetir la misma franja horaria en un día.');
  });

  it('allows the same opening-hours period on different days', () => {
    const openingHours = completeOpeningHours();
    openingHours[0] = {
      day: openingHours[0].day,
      periods: [{ start: '09:00', end: '18:00' }],
    };
    openingHours[1] = {
      day: openingHours[1].day,
      periods: [{ start: '09:00', end: '18:00' }],
    };
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const validateUpdate = service as unknown as {
      validateUpdate(dto: UpdateRestaurantDto): void;
    };

    expect(() =>
      validateUpdate.validateUpdate({ openingHours } as UpdateRestaurantDto),
    ).not.toThrow();
  });

  it('allows partial restaurant updates without opening hours', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const validateUpdate = service as unknown as {
      validateUpdate(dto: UpdateRestaurantDto): void;
    };

    expect(() =>
      validateUpdate.validateUpdate({
        restaurantName: 'Nuevo nombre',
      } as UpdateRestaurantDto),
    ).not.toThrow();
  });

  it('rejects timezone in the service even for an internal call', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const validateUpdate = service as unknown as {
      validateUpdate(dto: UpdateRestaurantDto): void;
    };

    expect(() =>
      validateUpdate.validateUpdate({
        timezone: 'America/New_York',
      } as UpdateRestaurantDto),
    ).toThrow(BadRequestException);
  });

  it('derives the default IANA timezone when the country changes', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const buildUpdatePayload = service as unknown as {
      buildUpdatePayload(dto: UpdateRestaurantDto): Record<string, unknown>;
    };

    expect(
      buildUpdatePayload.buildUpdatePayload({
        country: 'AR',
      } as UpdateRestaurantDto),
    ).toMatchObject({
      countryCode: 'AR',
      timezone: 'America/Argentina/Buenos_Aires',
    });
  });

  it('keeps currency independent from timezone updates', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const buildUpdatePayload = service as unknown as {
      buildUpdatePayload(dto: UpdateRestaurantDto): Record<string, unknown>;
    };

    expect(
      buildUpdatePayload.buildUpdatePayload({
        currency: 'USD',
      } as UpdateRestaurantDto),
    ).toEqual({ currencyCode: 'USD' });
  });

  it('does not change timezone during an unrelated partial update', () => {
    const service = new RestaurantsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const buildUpdatePayload = service as unknown as {
      buildUpdatePayload(dto: UpdateRestaurantDto): Record<string, unknown>;
    };

    expect(
      buildUpdatePayload.buildUpdatePayload({
        restaurantName: 'Nuevo nombre',
      } as UpdateRestaurantDto),
    ).toEqual({ name: 'Nuevo nombre' });
  });
});
