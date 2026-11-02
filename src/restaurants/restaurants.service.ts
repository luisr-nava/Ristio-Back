import {
  BadRequestException,
  ConflictException,
  Injectable,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuthService } from '../auth/auth.service.js';
import { User } from '../auth/entities/user.entity.js';
import { CreateRestaurantDto } from './dto/create-restaurant.dto.js';
import {
  CloudinaryService,
  UploadedRestaurantImage,
} from './cloudinary.service.js';
import { Restaurant } from './entities/restaurant.entity.js';

@Injectable()
export class RestaurantsService {
  constructor(
    @InjectRepository(Restaurant)
    private readonly restaurantRepository: Repository<Restaurant>,
    private readonly dataSource: DataSource,
    private readonly authService: AuthService,
    private readonly cloudinaryService: CloudinaryService,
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

        return restaurantRepository.save(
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
      });
    } catch (error) {
      if (uploadedImage) {
        await this.cloudinaryService.removeRestaurantImage(uploadedImage.publicId);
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

  private isAllowedImageContent(buffer: Buffer): boolean {
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    const isPng =
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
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
