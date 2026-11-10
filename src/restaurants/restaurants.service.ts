import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service.js';
import { User } from '../auth/entities/user.entity.js';
import { Account } from '../orders/entities/account.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { CreateRestaurantDto } from './dto/create-restaurant.dto.js';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto.js';
import {
  CloudinaryService,
  UploadedRestaurantImage,
} from './cloudinary.service.js';
import {
  OPENING_HOUR_DAYS,
  OpeningHours,
  Restaurant,
} from './entities/restaurant.entity.js';
import { MenuService } from '../menu/menu.service.js';

@Injectable()
export class RestaurantsService {
  constructor(
    @InjectRepository(Restaurant)
    private readonly restaurantRepository: Repository<Restaurant>,
    private readonly dataSource: DataSource,
    private readonly authService: AuthService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly menuService: MenuService,
  ) {}

  async createForOwner(
    ownerId: string,
    dto: CreateRestaurantDto,
    image?: { buffer: Buffer; size: number },
  ) {
    await this.assertOwnerCanCreateRestaurant(ownerId);
    this.validateTimezone(dto.timezone);
    this.validateImage(image);

    const restaurantId = randomUUID();
    let uploadedImage: UploadedRestaurantImage | null = null;
    if (image) {
      try {
        uploadedImage = await this.cloudinaryService.uploadRestaurantImage(
          restaurantId,
          image.buffer,
        );
      } catch {
        throw new BadRequestException({
          code: 'RESTAURANT_IMAGE_UPLOAD_FAILED',
          message: 'No se pudo subir la imagen del restaurante.',
        });
      }
    }

    let restaurant: Restaurant;
    try {
      restaurant = await this.dataSource.transaction(async (manager) => {
        const userRepository = manager.getRepository(User);
        const restaurantRepository = manager.getRepository(Restaurant);
        const owner = await userRepository.findOne({
          where: { id: ownerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!owner || !owner.isActive) {
          throw new UnauthorizedException('Usuario desactivado');
        }

        const existingRestaurant = await restaurantRepository.findOne({
          where: { ownerId },
        });
        if (existingRestaurant) {
          this.throwRestaurantAlreadyExists();
        }

        const savedRestaurant = await restaurantRepository.save(
          restaurantRepository.create({
            id: restaurantId,
            ownerId,
            name: dto.restaurantName,
            countryCode: dto.country,
            currencyCode: dto.currency,
            timezone: dto.timezone,
            address: dto.address,
            phone: dto.phone,
            businessEmail: dto.businessEmail,
            taxId: dto.taxId,
            imageUrl: uploadedImage?.secureUrl,
            imagePublicId: uploadedImage?.publicId,
          }),
        );
        await this.menuService.createDefaultCategories(
          manager,
          savedRestaurant.id,
        );
        return savedRestaurant;
      });
    } catch (error) {
      if (uploadedImage) {
        await this.cloudinaryService.removeRestaurantImage(
          restaurantId,
          uploadedImage.publicId,
        );
      }
      if (this.isUniqueViolation(error)) {
        this.throwRestaurantAlreadyExists();
      }
      throw error;
    }

    await this.authService.sendOnboardingVerificationCode(ownerId);
    const onboarding = await this.authService.getOnboardingState(ownerId);

    return {
      restaurant: this.toResponse(restaurant),
      onboarding,
    };
  }

  async getForOwner(ownerId: string, existingRestaurant?: Restaurant) {
    const restaurant =
      existingRestaurant ?? (await this.getOwnedCompletedRestaurant(ownerId));
    if (restaurant.ownerId !== ownerId) {
      throw new ForbiddenException({
        code: 'RESTAURANT_ACCESS_DENIED',
        message: 'No tenés autorización para consultar este restaurante.',
      });
    }
    return { restaurant: this.toResponse(restaurant) };
  }

  async updateForOwner(
    ownerId: string,
    dto: UpdateRestaurantDto,
    image?: { buffer: Buffer; size: number },
    existingRestaurant?: Restaurant,
  ) {
    const restaurant =
      existingRestaurant ?? (await this.getOwnedCompletedRestaurant(ownerId));
    this.validateUpdate(dto, image);
    this.validateImage(image);

    let uploadedImage: UploadedRestaurantImage | null = null;
    if (image) {
      try {
        uploadedImage = await this.cloudinaryService.uploadRestaurantImage(
          restaurant.id,
          image.buffer,
        );
      } catch {
        throw new BadRequestException({
          code: 'RESTAURANT_IMAGE_UPLOAD_FAILED',
          message: 'No se pudo subir la imagen del restaurante.',
        });
      }
    }

    let updatedRestaurant: Restaurant;
    let previousImagePublicId: string | null = null;
    try {
      const result = await this.dataSource.transaction(async (manager) => {
        const userRepository = manager.getRepository(User);
        const restaurantRepository = manager.getRepository(Restaurant);
        const owner = await userRepository.findOne({
          where: { id: ownerId },
          lock: { mode: 'pessimistic_write' },
        });
        const ownedRestaurant = await restaurantRepository.findOne({
          where: { ownerId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!ownedRestaurant) {
          throw new NotFoundException('Restaurante no encontrado.');
        }
        if (!owner || !owner.isActive) {
          throw new UnauthorizedException('Usuario desactivado');
        }
        if (!owner.isVerify) {
          this.throwOnboardingNotCompleted();
        }

        if (
          dto.currency !== undefined &&
          dto.currency !== ownedRestaurant.currencyCode &&
          ((await manager
            .getRepository(Order)
            .createQueryBuilder('order')
            .where('order.restaurantId = :restaurantId', {
              restaurantId: ownedRestaurant.id,
            })
            .getExists()) ||
            (await manager
              .getRepository(Account)
              .createQueryBuilder('account')
              .where('account.restaurantId = :restaurantId', {
                restaurantId: ownedRestaurant.id,
              })
              .getExists()))
        ) {
          throw new ConflictException({
            code: 'RESTAURANT_CURRENCY_CHANGE_BLOCKED',
            message:
              'No podés cambiar la moneda mientras existan operaciones históricas.',
          });
        }

        const changes = this.buildUpdatePayload(dto);
        if (uploadedImage) {
          changes.imageUrl = uploadedImage.secureUrl;
          changes.imagePublicId = uploadedImage.publicId;
        } else if (dto.removeImage === true) {
          changes.imageUrl = null;
          changes.imagePublicId = null;
        }

        const previousImage =
          uploadedImage || dto.removeImage === true
            ? (ownedRestaurant.imagePublicId ?? null)
            : null;
        const savedRestaurant = Object.keys(changes).length
          ? await restaurantRepository.save(
              restaurantRepository.merge(ownedRestaurant, changes),
            )
          : ownedRestaurant;

        return { restaurant: savedRestaurant, previousImage };
      });
      updatedRestaurant = result.restaurant;
      previousImagePublicId = result.previousImage;
    } catch (error) {
      if (uploadedImage) {
        await this.cloudinaryService.removeRestaurantImage(
          restaurant.id,
          uploadedImage.publicId,
        );
      }
      throw error;
    }

    let imageCleanupPending = false;
    if (previousImagePublicId) {
      const imageRemoved = await this.cloudinaryService.removeRestaurantImage(
        updatedRestaurant.id,
        previousImagePublicId,
      );
      imageCleanupPending = !imageRemoved;
    }

    return {
      restaurant: this.toResponse(updatedRestaurant),
      imageCleanupPending,
    };
  }

  private async assertOwnerCanCreateRestaurant(ownerId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const restaurantRepository = manager.getRepository(Restaurant);
      const owner = await userRepository.findOne({
        where: { id: ownerId },
        lock: { mode: 'pessimistic_read' },
      });

      if (!owner || !owner.isActive) {
        throw new UnauthorizedException('Usuario desactivado');
      }

      const existingRestaurant = await restaurantRepository.findOne({
        where: { ownerId },
      });
      if (existingRestaurant) {
        this.throwRestaurantAlreadyExists();
      }
    });
  }

  private async getOwnedCompletedRestaurant(
    ownerId: string,
  ): Promise<Restaurant> {
    const [owner, restaurant] = await Promise.all([
      this.dataSource.getRepository(User).findOne({ where: { id: ownerId } }),
      this.restaurantRepository.findOne({ where: { ownerId } }),
    ]);

    if (!restaurant) {
      throw new NotFoundException('Restaurante no encontrado.');
    }
    if (!owner || !owner.isActive) {
      throw new UnauthorizedException('Usuario desactivado');
    }
    if (!owner.isVerify) {
      this.throwOnboardingNotCompleted();
    }

    return restaurant;
  }

  private validateUpdate(
    dto: UpdateRestaurantDto,
    image?: { buffer: Buffer; size: number },
  ): void {
    if (image && dto.removeImage === true) {
      throw new BadRequestException({
        code: 'RESTAURANT_IMAGE_ACTION_CONFLICT',
        message: 'No podés subir y eliminar una imagen en la misma solicitud.',
      });
    }

    for (const field of [
      'restaurantName',
      'country',
      'currency',
      'timezone',
    ] as const) {
      this.assertRequiredFieldWasNotCleared(dto, field);
    }

    if (this.hasField(dto, 'timezone') && dto.timezone) {
      this.validateTimezone(dto.timezone);
    }
    if (this.hasField(dto, 'openingHours')) {
      this.validateOpeningHours(dto.openingHours);
    }
  }

  private assertRequiredFieldWasNotCleared(
    dto: UpdateRestaurantDto,
    field: 'restaurantName' | 'country' | 'currency' | 'timezone',
  ): void {
    if (
      this.hasField(dto, field) &&
      (dto[field] === undefined || dto[field] === null)
    ) {
      throw new BadRequestException({
        code: 'INVALID_RESTAURANT_FIELD',
        message: `${field} no puede estar vacío.`,
      });
    }
  }

  private buildUpdatePayload(dto: UpdateRestaurantDto): Partial<Restaurant> {
    const changes: Partial<Restaurant> = {};

    if (this.hasField(dto, 'restaurantName')) {
      changes.name = dto.restaurantName;
    }
    if (this.hasField(dto, 'country')) {
      changes.countryCode = dto.country;
    }
    if (this.hasField(dto, 'currency')) {
      changes.currencyCode = dto.currency;
    }
    if (this.hasField(dto, 'timezone')) {
      changes.timezone = dto.timezone;
    }
    if (this.hasField(dto, 'openingHours')) {
      changes.openingHours = dto.openingHours as OpeningHours;
    }

    for (const field of [
      'address',
      'phone',
      'businessEmail',
      'taxId',
    ] as const) {
      if (this.hasField(dto, field)) {
        changes[field] = dto[field] ?? null;
      }
    }

    return changes;
  }

  private hasField(
    dto: UpdateRestaurantDto,
    field: keyof UpdateRestaurantDto,
  ): boolean {
    return Object.prototype.hasOwnProperty.call(dto, field);
  }

  private validateImage(image?: { buffer: Buffer; size: number }): void {
    if (!image) {
      return;
    }

    if (image.size > 5 * 1024 * 1024) {
      throw new PayloadTooLargeException({
        code: 'RESTAURANT_IMAGE_TOO_LARGE',
        message: 'La imagen no puede superar los 5 MB.',
      });
    }

    if (!this.isAllowedImageContent(image.buffer)) {
      throw new BadRequestException({
        code: 'INVALID_RESTAURANT_IMAGE',
        message: 'La imagen debe ser un archivo JPEG, PNG o WebP válido.',
      });
    }
  }

  private validateTimezone(timezone: string): void {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      throw new BadRequestException({
        code: 'INVALID_TIMEZONE',
        message: 'timezone debe ser una zona horaria IANA válida.',
      });
    }
  }

  private validateOpeningHours(value: unknown): asserts value is OpeningHours {
    if (!Array.isArray(value) || value.length !== OPENING_HOUR_DAYS.length) {
      throw new BadRequestException({
        code: 'INVALID_OPENING_HOURS',
        message: 'Debés configurar exactamente los siete días de la semana.',
      });
    }
    const dayIndex = new Map(
      OPENING_HOUR_DAYS.map((day, index) => [day, index]),
    );
    const seenDays = new Set<string>();
    const shiftIds = new Set<string>();
    const intervals: Array<{ start: number; end: number }> = [];
    for (const entry of value) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('day' in entry) ||
        !('periods' in entry) ||
        typeof entry.day !== 'string' ||
        !dayIndex.has(entry.day as (typeof OPENING_HOUR_DAYS)[number]) ||
        seenDays.has(entry.day) ||
        !Array.isArray(entry.periods)
      ) {
        throw new BadRequestException({
          code: 'INVALID_OPENING_HOURS',
          message: 'Los días y franjas horarias no son válidos.',
        });
      }
      seenDays.add(entry.day);
      const index = dayIndex.get(
        entry.day as (typeof OPENING_HOUR_DAYS)[number],
      )!;
      for (const period of entry.periods) {
        if (
          !period ||
          typeof period !== 'object' ||
          !('start' in period) ||
          !('end' in period) ||
          typeof period.start !== 'string' ||
          typeof period.end !== 'string' ||
          ('id' in period &&
            period.id !== undefined &&
            (typeof period.id !== 'string' || period.id.length > 120)) ||
          ('name' in period &&
            period.name !== undefined &&
            (typeof period.name !== 'string' || period.name.length > 80)) ||
          ('isEnabled' in period &&
            period.isEnabled !== undefined &&
            typeof period.isEnabled !== 'boolean') ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(period.start) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(period.end)
        ) {
          throw new BadRequestException({
            code: 'INVALID_OPENING_HOURS',
            message: 'Las franjas deben usar el formato HH:mm.',
          });
        }
        const startMinutes = this.timeToMinutes(period.start);
        const endMinutes = this.timeToMinutes(period.end);
        if (period.id) {
          if (shiftIds.has(period.id)) {
            throw new BadRequestException({
              code: 'INVALID_OPENING_HOURS',
              message: 'Los identificadores de las franjas deben ser únicos.',
            });
          }
          shiftIds.add(period.id);
        }
        if (startMinutes === endMinutes) {
          throw new BadRequestException({
            code: 'INVALID_OPENING_HOURS',
            message: 'Una franja horaria debe tener una duración positiva.',
          });
        }
        if (period.isEnabled !== false) {
          intervals.push({
            start: index * 1440 + startMinutes,
            end:
              index * 1440 +
              endMinutes +
              (endMinutes < startMinutes ? 1440 : 0),
          });
        }
      }
    }
    if (seenDays.size !== OPENING_HOUR_DAYS.length) {
      throw new BadRequestException({
        code: 'INVALID_OPENING_HOURS',
        message: 'Debés incluir cada día de la semana una sola vez.',
      });
    }
    const weekMinutes = 7 * 1440;
    for (let index = 0; index < intervals.length; index += 1) {
      for (
        let otherIndex = index + 1;
        otherIndex < intervals.length;
        otherIndex += 1
      ) {
        const current = intervals[index];
        const other = intervals[otherIndex];
        for (const offset of [-weekMinutes, 0, weekMinutes]) {
          if (
            current.start < other.end + offset &&
            other.start + offset < current.end
          ) {
            throw new BadRequestException({
              code: 'OPENING_HOURS_OVERLAP',
              message: 'Las franjas horarias no pueden superponerse.',
            });
          }
        }
      }
    }
  }

  private timeToMinutes(value: string) {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  }

  private isAllowedImageContent(buffer: Buffer): boolean {
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    const isPng =
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    return isJpeg || isPng || isWebp;
  }

  private throwRestaurantAlreadyExists(): never {
    throw new ConflictException({
      code: 'RESTAURANT_ALREADY_EXISTS',
      message: 'El usuario ya tiene un restaurante registrado.',
    });
  }

  private throwOnboardingNotCompleted(): never {
    throw new ForbiddenException({
      code: 'ONBOARDING_NOT_COMPLETED',
      message:
        'Debés completar la verificación de correo antes de editar el restaurante.',
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === '23505'
    );
  }

  private toResponse(restaurant: Restaurant) {
    return {
      id: restaurant.id,
      name: restaurant.name,
      countryCode: restaurant.countryCode,
      currencyCode: restaurant.currencyCode,
      timezone: restaurant.timezone,
      openingHours: restaurant.openingHours ?? [],
      address: restaurant.address ?? null,
      phone: restaurant.phone ?? null,
      businessEmail: restaurant.businessEmail ?? null,
      taxId: restaurant.taxId ?? null,
      image: restaurant.imageUrl ?? null,
      createdAt: restaurant.createdAt,
      updatedAt: restaurant.updatedAt,
    };
  }
}
