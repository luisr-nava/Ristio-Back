import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ReportSection, ReportsQueryDto } from './reports-query.dto.js';

describe('ReportsQueryDto', () => {
  it('accepts supported sections in either scalar or array query form', async () => {
    const scalar = plainToInstance(ReportsQueryDto, { sections: 'sales' });
    const array = plainToInstance(ReportsQueryDto, {
      sections: [ReportSection.TABLES],
    });
    const team = plainToInstance(ReportsQueryDto, {
      sections: [ReportSection.TEAM],
    });
    const reservations = plainToInstance(ReportsQueryDto, {
      sections: [ReportSection.RESERVATIONS],
    });

    await expect(validate(scalar)).resolves.toEqual([]);
    await expect(validate(array)).resolves.toEqual([]);
    await expect(validate(team)).resolves.toEqual([]);
    await expect(validate(reservations)).resolves.toEqual([]);
    expect(scalar.sections).toEqual([ReportSection.SALES]);
  });

  it('rejects unknown sections', async () => {
    const unknown = plainToInstance(ReportsQueryDto, {
      sections: ['unknown'],
    });

    await expect(validate(unknown)).resolves.not.toEqual([]);
  });

  it('validates pagination values for the menu section', async () => {
    const valid = plainToInstance(ReportsQueryDto, {
      sections: [ReportSection.MENU],
      page: '2',
      limit: '100',
    });
    const invalid = plainToInstance(ReportsQueryDto, {
      sections: [ReportSection.MENU],
      page: '0',
      limit: '101',
    });

    await expect(validate(valid)).resolves.toEqual([]);
    await expect(validate(invalid)).resolves.not.toEqual([]);
    expect(valid.page).toBe(2);
    expect(valid.limit).toBe(100);
  });
});
