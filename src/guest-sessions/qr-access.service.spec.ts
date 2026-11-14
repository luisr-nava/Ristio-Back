import { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { QrAccessService } from './qr-access.service.js';

describe('QrAccessService', () => {
  it('returns public table and restaurant data without creating an account', async () => {
    const findOne = vi.fn().mockResolvedValue({
      id: 'table-id',
      name: 'Mesa 4',
      floor: { deletedAt: null },
      restaurant: {
        id: 'restaurant-id',
        name: 'Restaurante Demo',
        imageUrl: null,
        currencyCode: 'ARS',
        timezone: 'America/Argentina/Buenos_Aires',
      },
    });
    const dataSource = {
      getRepository: vi.fn().mockReturnValue({ findOne }),
    } as unknown as DataSource;
    const service = new QrAccessService(dataSource);

    await expect(service.getPublicContext('valid-qr-token')).resolves.toEqual({
      restaurant: {
        id: 'restaurant-id',
        name: 'Restaurante Demo',
        image: null,
        currencyCode: 'ARS',
        timezone: 'America/Argentina/Buenos_Aires',
      },
      table: {
        id: 'table-id',
        name: 'Mesa 4',
      },
    });

    expect(findOne).toHaveBeenCalledWith({
      where: {
        qrToken: 'valid-qr-token',
        type: 'TABLE',
        deletedAt: expect.anything(),
        isEnabled: true,
      },
      relations: {
        floor: true,
        restaurant: true,
      },
    });
  });

  it('rejects a disabled, archived, or unknown table with the public QR error', async () => {
    const dataSource = {
      getRepository: vi.fn().mockReturnValue({
        findOne: vi.fn().mockResolvedValue(null),
      }),
    } as unknown as DataSource;
    const service = new QrAccessService(dataSource);

    await expect(
      service.getPublicContext('unknown-token'),
    ).rejects.toMatchObject({
      response: {
        code: 'QR_TABLE_NOT_FOUND',
      },
    });
  });
});
