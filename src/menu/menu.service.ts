import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { ListCategoriesDto } from './dto/list-categories.dto.js';
import { UpdateCategoryOrderDto } from './dto/update-category-order.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { Category } from './entities/category.entity.js';

const DEFAULT_CATEGORIES = [
  { name: 'Bebidas', presetKey: 'bebidas' },
  { name: 'Entradas', presetKey: 'entradas' },
  { name: 'Guarniciones', presetKey: 'guarniciones' },
  { name: 'Platos principales', presetKey: 'platos-principales' },
  { name: 'Postres', presetKey: 'postres' },
  { name: 'Promos', presetKey: 'promos' },
] as const;

const CATEGORY_SORT_COLUMNS = {
  sortOrder: 'category."sortOrder"',
  name: 'category."normalizedName"',
  createdAt: 'category."createdAt"',
} as const;

@Injectable()
export class MenuService {
  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    private readonly dataSource: DataSource,
  ) {}

  async createDefaultCategories(
    manager: EntityManager,
    restaurantId: string,
  ): Promise<void> {
    const categoryRepository = manager.getRepository(Category);
    await categoryRepository
      .createQueryBuilder()
      .insert()
      .into(Category)
      .values(
        DEFAULT_CATEGORIES.map((category, index) => ({
          restaurantId,
          name: category.name,
          normalizedName: this.normalizeName(category.name),
          presetKey: category.presetKey,
          sortOrder: index,
        })),
      )
      .orIgnore()
      .execute();
  }

  async listCategories(restaurantId: string, query: ListCategoriesDto) {
    await this.withLockedRestaurant(restaurantId, async () => undefined);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const sortBy = query.sortBy ?? 'sortOrder';
    const order = query.order === 'desc' ? 'DESC' : 'ASC';
    const [categories, total] = await this.categoryRepository
      .createQueryBuilder('category')
      .where('category."restaurantId" = :restaurantId', { restaurantId })
      .andWhere(this.statusCondition(query.status))
      .orderBy(CATEGORY_SORT_COLUMNS[sortBy], order)
      .addOrderBy('category."id"', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const totalPages = Math.ceil(total / limit);

    return {
      data: categories.map((category) => this.toResponse(category)),
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async createCategory(restaurantId: string, dto: CreateCategoryDto) {
    const name = dto.name.trim();
    const normalizedName = this.normalizeName(name);

    try {
      const category = await this.withLockedRestaurant(
        restaurantId,
        async (manager) => {
          const categoryRepository = manager.getRepository(Category);
          const lastCategory = await categoryRepository
            .createQueryBuilder('category')
            .where('category."restaurantId" = :restaurantId', { restaurantId })
            .andWhere('category."deletedAt" IS NULL')
            .orderBy('category."sortOrder"', 'DESC')
            .getOne();

          return categoryRepository.save(
            categoryRepository.create({
              restaurantId,
              name,
              normalizedName,
              presetKey: null,
              sortOrder: (lastCategory?.sortOrder ?? -1) + 1,
            }),
          );
        },
      );
      return this.toResponse(category);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        this.throwCategoryAlreadyExists();
      }
      throw error;
    }
  }

  async updateCategory(
    restaurantId: string,
    categoryId: string,
    dto: UpdateCategoryDto,
  ) {
    const name = dto.name.trim();
    const normalizedName = this.normalizeName(name);

    try {
      const category = await this.withLockedRestaurant(
        restaurantId,
        async (manager) => {
          const category = await this.findCategory(manager, restaurantId, categoryId);
          if (category.deletedAt) {
            this.throwCategoryArchived();
          }
          if (category.presetKey) {
            this.throwDefaultCategoryReadonly();
          }

          category.name = name;
          category.normalizedName = normalizedName;
          return manager.getRepository(Category).save(category);
        },
      );
      return this.toResponse(category);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        this.throwCategoryAlreadyExists();
      }
      throw error;
    }
  }

  async archiveCategory(
    restaurantId: string,
    categoryId: string,
    userId: string,
  ) {
    const category = await this.withLockedRestaurant(
      restaurantId,
      async (manager) => {
        const category = await this.findCategory(manager, restaurantId, categoryId);
        if (category.deletedAt) {
          this.throwCategoryArchived();
        }
        if (category.presetKey) {
          this.throwDefaultCategoryDeleteReadonly();
        }

        category.deletedAt = new Date();
        category.deletedBy = userId;
        return manager.getRepository(Category).save(category);
      },
    );

    return this.toResponse(category);
  }

  async restoreCategory(restaurantId: string, categoryId: string) {
    try {
      const category = await this.withLockedRestaurant(
        restaurantId,
        async (manager) => {
          const category = await this.findCategory(manager, restaurantId, categoryId);
          if (!category.deletedAt) {
            throw new ConflictException({
              code: 'CATEGORY_RESTORE_CONFLICT',
              message: 'La categoría ya se encuentra activa.',
            });
          }

          category.deletedAt = null;
          category.deletedBy = null;
          return manager.getRepository(Category).save(category);
        },
      );
      return this.toResponse(category);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'CATEGORY_RESTORE_CONFLICT',
          message: 'Ya existe una categoría activa con ese nombre.',
        });
      }
      throw error;
    }
  }

  async updateCategoryOrder(
    restaurantId: string,
    dto: UpdateCategoryOrderDto,
  ) {
    const categories = await this.withLockedRestaurant(
      restaurantId,
      async (manager) => {
        const categoryRepository = manager.getRepository(Category);
        const activeCategories = await categoryRepository
          .createQueryBuilder('category')
          .setLock('pessimistic_write')
          .where('category."restaurantId" = :restaurantId', { restaurantId })
          .andWhere('category."deletedAt" IS NULL')
          .getMany();

        const suppliedIds = new Set(dto.categoryIds);
        const activeIds = new Set(activeCategories.map((category) => category.id));
        if (
          suppliedIds.size !== dto.categoryIds.length ||
          suppliedIds.size !== activeIds.size ||
          [...suppliedIds].some((id) => !activeIds.has(id))
        ) {
          throw new ConflictException({
            code: 'INVALID_CATEGORY_ORDER',
            message:
              'El orden debe contener exactamente las categorías activas del restaurante.',
          });
        }

        const categoriesById = new Map(
          activeCategories.map((category) => [category.id, category]),
        );
        for (const [sortOrder, categoryId] of dto.categoryIds.entries()) {
          const category = categoriesById.get(categoryId);
          if (category) {
            category.sortOrder = sortOrder;
            await categoryRepository.save(category);
          }
        }

        return dto.categoryIds.map((id) => categoriesById.get(id)!);
      },
    );

    return categories.map((category) => this.toResponse(category));
  }

  private async withLockedRestaurant<T>(
    restaurantId: string,
    operation: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      const restaurant = await manager.getRepository(Restaurant).findOne({
        where: { id: restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!restaurant) {
        this.throwCategoryNotFound();
      }

      await this.createDefaultCategories(manager, restaurantId);
      return operation(manager);
    });
  }

  private async findCategory(
    manager: EntityManager,
    restaurantId: string,
    categoryId: string,
  ): Promise<Category> {
    const category = await manager.getRepository(Category).findOne({
      where: { id: categoryId, restaurantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!category) {
      this.throwCategoryNotFound();
    }
    return category;
  }

  private normalizeName(name: string): string {
    return name
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('es');
  }

  private statusCondition(status?: ListCategoriesDto['status']): string {
    if (status === 'archived') {
      return 'category."deletedAt" IS NOT NULL';
    }
    if (status === 'all') {
      return '1 = 1';
    }
    return 'category."deletedAt" IS NULL';
  }

  private toResponse(category: Category) {
    return {
      id: category.id,
      name: category.name,
      presetKey: category.presetKey ?? null,
      isDefault: Boolean(category.presetKey),
      sortOrder: category.sortOrder,
      createdAt: category.createdAt,
      updatedAt: category.updatedAt,
    };
  }

  private throwCategoryAlreadyExists(): never {
    throw new ConflictException({
      code: 'CATEGORY_ALREADY_EXISTS',
      message: 'Ya existe una categoría activa con ese nombre.',
    });
  }

  private throwCategoryNotFound(): never {
    throw new NotFoundException({
      code: 'CATEGORY_NOT_FOUND',
      message: 'Categoría no encontrada.',
    });
  }

  private throwCategoryArchived(): never {
    throw new ConflictException({
      code: 'CATEGORY_ARCHIVED',
      message: 'La categoría está archivada.',
    });
  }

  private throwDefaultCategoryReadonly(): never {
    throw new ForbiddenException({
      code: 'CATEGORY_DEFAULT_READONLY',
      message: 'No se pueden modificar las categorías predeterminadas.',
    });
  }

  private throwDefaultCategoryDeleteReadonly(): never {
    throw new ForbiddenException({
      code: 'CATEGORY_DEFAULT_READONLY',
      message: 'No se pueden eliminar las categorías predeterminadas.',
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
}
