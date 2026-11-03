import { BadRequestException, PipeTransform } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import type { ClassConstructor } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { CreateBarDto } from '../dto/create-bar.dto.js';
import { CreateServiceLocationDto } from '../dto/create-service-location.dto.js';
import { ServiceLocationType } from '../entities/service-location.entity.js';

export class CreateServiceLocationPipe implements PipeTransform {
  async transform(
    value: unknown,
  ): Promise<CreateServiceLocationDto | CreateBarDto> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('El cuerpo de la solicitud no es válido.');
    }

    const body = value as Record<string, unknown>;
    const type = body.type;
    if (type === ServiceLocationType.TABLE) {
      this.assertRawNumbers(body, ['capacity', 'width', 'height', 'rotation']);
      return this.validateDto(CreateServiceLocationDto, value);
    }
    if (type === ServiceLocationType.BAR) {
      this.assertRawNumbers(body, ['seatCount', 'width', 'height', 'rotation']);
      return this.validateDto(CreateBarDto, value);
    }

    throw new BadRequestException({
      code: 'INVALID_SERVICE_LOCATION_TYPE',
      message: 'El tipo de ubicación debe ser TABLE o BAR.',
    });
  }

  private async validateDto<T extends object>(
    dtoClass: ClassConstructor<T>,
    value: object,
  ): Promise<T> {
    const dto = plainToInstance(dtoClass, value);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      validationError: { target: false, value: false },
    });
    if (errors.length) {
      throw new BadRequestException(this.messages(errors));
    }
    return dto;
  }

  private assertRawNumbers(body: Record<string, unknown>, fields: string[]) {
    if (
      fields.some((field) => field in body && typeof body[field] !== 'number')
    ) {
      throw new BadRequestException({
        code: 'INVALID_SERVICE_LOCATION_INPUT',
        message: 'Los campos numéricos deben enviarse como números JSON.',
      });
    }
  }

  private messages(errors: ValidationError[]): string[] {
    return errors.flatMap((error) => [
      ...Object.values(error.constraints ?? {}),
      ...this.messages(error.children ?? []),
    ]);
  }
}
