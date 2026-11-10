import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { OPENING_HOUR_DAYS } from './entities/restaurant.entity.js';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto.js';
import { RestaurantsService } from './restaurants.service.js';

function completeOpeningHours() {
  return OPENING_HOUR_DAYS.map((day) => ({
    day,
    periods: [],
  }));
}

describe('RestaurantsService configuration validation', () => {
  it('rejects unsupported currency codes through the update DTO', async () => {
    const dto = plainToInstance(UpdateRestaurantDto, { currency: 'ZZZ' });

    const errors = await validate(dto);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('currency');
  });

  it('rejects overlapping opening-hours periods', () => {
    const openingHours = completeOpeningHours();
    openingHours[0] = {
      day: openingHours[0].day,
      periods: [
        { start: '10:00', end: '14:00' },
        { start: '13:00', end: '17:00' },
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
    ).toThrow(BadRequestException);
  });
});
