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
import { Product } from './entities/product.entity.js';
import { ProductDeletion } from './entities/product-deletion.entity.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { ListProductsDto } from './dto/list-products.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import {
  CloudinaryService,
  UploadedRestaurantImage,
} from '../restaurants/cloudinary.service.js';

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
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductDeletion)
    private readonly productDeletionRepository: Repository<ProductDeletion>,
    private readonly dataSource: DataSource,
    private readonly cloudinaryService: CloudinaryService,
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

  async listCategories(
    restaurantId: string,
    query: ListCategoriesDto,
    publicRead = false,
  ) {
    if (!publicRead) {
      await this.withLockedRestaurant(restaurantId, async () => undefined);
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const sortBy = query.sortBy ?? 'sortOrder';
    const order = query.order === 'desc' ? 'DESC' : 'ASC';
    const [categories, total] = await this.categoryRepository
      .createQueryBuilder('category')
      .where('category."restaurantId" = :restaurantId', { restaurantId })
      .andWhere(this.statusCondition(publicRead ? 'active' : query.status))
      .orderBy(CATEGORY_SORT_COLUMNS[sortBy], order)
      .addOrderBy('category."id"', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const totalPages = Math.ceil(total / limit);

    return {
      data: categories.map((category) =>
        publicRead
          ? this.toGuestCategoryResponse(category)
          : this.toResponse(category),
      ),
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
          const category = await this.findCategory(
            manager,
            restaurantId,
            categoryId,
          );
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
        const category = await this.findCategory(
          manager,
          restaurantId,
          categoryId,
        );
        if (category.deletedAt) {
          this.throwCategoryArchived();
        }
        if (category.presetKey) {
          this.throwDefaultCategoryDeleteReadonly();
        }
        if (
          await manager.getRepository(Product).count({ where: { categoryId } })
        ) {
          throw new ConflictException({
            code: 'CATEGORY_HAS_PRODUCTS',
            message:
              'No podés eliminar una categoría que tiene productos asignados.',
          });
        }

        category.deletedAt = new Date();
        category.deletedBy = userId;
        return manager.getRepository(Category).save(category);
      },
    );

    return this.toResponse(category);
  }

  async createProduct(
    restaurantId: string,
    dto: CreateProductDto,
    image?: { buffer: Buffer; size: number },
  ) {
    this.validateProductImage(image);
    await this.assertActiveCategory(restaurantId, dto.categoryId);
    let uploaded: UploadedRestaurantImage | null = null;
    if (image)
      uploaded = await this.cloudinaryService.uploadProductImage(
        restaurantId,
        image.buffer,
      );
    try {
      const product = await this.dataSource.transaction(async (manager) => {
        const category = await manager.getRepository(Category).findOne({
          where: { id: dto.categoryId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!category || category.deletedAt) this.throwCategoryNotFound();
        return manager.getRepository(Product).save(
          manager.getRepository(Product).create({
            restaurantId,
            categoryId: category.id,
            name: dto.name.trim(),
            description: dto.description ?? null,
            priceMinor: dto.priceMinor,
            isAvailable: dto.isAvailable ?? true,
            imageUrl: uploaded?.secureUrl ?? null,
            imagePublicId: uploaded?.publicId ?? null,
          }),
        );
      });
      const persisted = await this.productRepository.findOne({
        where: { id: product.id },
        relations: { restaurant: true, category: true },
      });
      return this.toProductResponse(
        persisted!,
        persisted!.restaurant,
        persisted!.category,
      );
    } catch (error) {
      if (uploaded)
        await this.cloudinaryService.removeRestaurantImage(
          restaurantId,
          uploaded.publicId,
        );
      throw error;
    }
  }

  async listProducts(
    restaurantId: string,
    query: ListProductsDto,
    publicRead = false,
  ) {
    const page = query.page ?? 1,
      limit = query.limit ?? 20;
    const columns = {
      name: 'product.name',
      priceMinor: 'product.priceMinor',
      createdAt: 'product.createdAt',
    } as const;
    const qb = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.restaurant', 'restaurant')
      .where('product.restaurantId = :restaurantId', { restaurantId });

    if (publicRead || query.availableOnly === true) {
      qb.andWhere('product.deletedAt IS NULL')
        .andWhere('product.isAvailable = true')
        .andWhere('category.id IS NOT NULL')
        .andWhere('category.deletedAt IS NULL');
    } else if (query.status === 'archived') {
      qb.andWhere('product.deletedAt IS NOT NULL');
    } else if (query.status !== 'all') {
      qb.andWhere('product.deletedAt IS NULL');
    }

    if (query.categoryId)
      qb.andWhere('product.categoryId = :categoryId', {
        categoryId: query.categoryId,
      });
    if (query.search?.trim())
      qb.andWhere('LOWER(product.name) LIKE :search', {
        search: `%${query.search.trim().toLowerCase()}%`,
      });
    const [products, total] = await qb
      .orderBy(
        columns[query.sortBy ?? 'name'],
        query.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('product.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const totalPages = Math.ceil(total / limit);
    return {
      data: products.map((product) =>
        publicRead
          ? this.toGuestProductResponse(
              product,
              product.restaurant,
              product.category,
            )
          : this.toProductResponse(
              product,
              product.restaurant,
              product.category,
            ),
      ),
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

  async updateProduct(
    restaurantId: string,
    productId: string,
    dto: UpdateProductDto,
    image?: { buffer: Buffer; size: number },
  ) {
    if (image && dto.removeImage === true)
      throw new ConflictException({
        code: 'PRODUCT_IMAGE_ACTION_CONFLICT',
        message: 'No podés subir y eliminar una imagen en la misma solicitud.',
      });
    this.validateProductImage(image);
    let uploaded: UploadedRestaurantImage | null = null;
    if (image)
      uploaded = await this.cloudinaryService.uploadProductImage(
        restaurantId,
        image.buffer,
      );
    try {
      const result = await this.dataSource.transaction(async (manager) => {
        const products = manager.getRepository(Product),
          categories = manager.getRepository(Category);
        const product = await products.findOne({
          where: { id: productId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!product) this.throwProductNotFound();
        if (product!.deletedAt)
          throw new ConflictException({
            code: 'PRODUCT_ARCHIVED',
            message: 'No se puede modificar un producto archivado.',
          });
        if (dto.categoryId && dto.categoryId !== product!.categoryId) {
          const category = await categories.findOne({
            where: { id: dto.categoryId, restaurantId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!category || category.deletedAt) this.throwCategoryNotFound();
          product!.categoryId = category.id;
        }
        const old =
          uploaded || dto.removeImage ? (product!.imagePublicId ?? null) : null;
        if (dto.name !== undefined) product!.name = dto.name.trim();
        if (dto.description !== undefined)
          product!.description = dto.description ?? null;
        if (dto.priceMinor !== undefined) product!.priceMinor = dto.priceMinor;
        if (dto.isAvailable !== undefined)
          product!.isAvailable = dto.isAvailable;
        if (uploaded) {
          product!.imageUrl = uploaded.secureUrl;
          product!.imagePublicId = uploaded.publicId;
        } else if (dto.removeImage) {
          product!.imageUrl = null;
          product!.imagePublicId = null;
        }
        return { product: await products.save(product!), old };
      });
      const persisted = await this.productRepository.findOne({
        where: { id: result.product.id },
        relations: { restaurant: true, category: true },
      });
      const pending = result.old
        ? !(await this.cloudinaryService.removeRestaurantImage(
            restaurantId,
            result.old,
          ))
        : false;
      return {
        product: this.toProductResponse(
          persisted!,
          persisted!.restaurant,
          persisted!.category,
        ),
        imageCleanupPending: pending,
      };
    } catch (error) {
      if (uploaded)
        await this.cloudinaryService.removeRestaurantImage(
          restaurantId,
          uploaded.publicId,
        );
      throw error;
    }
  }

  async archiveProduct(
    restaurantId: string,
    productId: string,
    userId: string,
  ) {
    const product = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Product);
      const product = await repo.findOne({
        where: { id: productId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product) this.throwProductNotFound();
      if (product!.deletedAt)
        throw new ConflictException({
          code: 'PRODUCT_ARCHIVED',
          message: 'No se puede modificar un producto archivado.',
        });
      product!.deletedAt = new Date();
      product!.deletedBy = userId;
      return repo.save(product!);
    });
    const persisted = await this.productRepository.findOne({
      where: { id: product.id },
      relations: { restaurant: true, category: true },
    });
    return {
      ...this.toProductResponse(
        persisted!,
        persisted!.restaurant,
        persisted!.category,
      ),
      deletedAt: persisted!.deletedAt,
      deletedBy: persisted!.deletedBy,
    };
  }

  async restoreProduct(restaurantId: string, productId: string) {
    const product = await this.dataSource.transaction(async (manager) => {
      const products = manager.getRepository(Product);
      const product = await products.findOne({
        where: { id: productId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product) this.throwProductNotFound();
      if (!product!.deletedAt)
        throw new ConflictException({
          code: 'PRODUCT_NOT_ARCHIVED',
          message: 'El producto no está archivado.',
        });
      const category = await manager.getRepository(Category).findOne({
        where: { id: product!.categoryId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!category || category.deletedAt)
        throw new ConflictException({
          code: 'PRODUCT_CATEGORY_UNAVAILABLE',
          message: 'La categoría asociada no está disponible.',
        });
      product!.deletedAt = null;
      product!.deletedBy = null;
      return products.save(product!);
    });
    const persisted = await this.productRepository.findOne({
      where: { id: product.id },
      relations: { restaurant: true, category: true },
    });
    return this.toProductResponse(
      persisted!,
      persisted!.restaurant,
      persisted!.category,
    );
  }

  async permanentlyDeleteProduct(
    restaurantId: string,
    productId: string,
    userId: string,
    confirm: true,
  ) {
    const result = await this.dataSource.transaction(async (manager) => {
      const product = await manager.getRepository(Product).findOne({
        where: { id: productId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product) this.throwProductNotFound();
      if (!product!.deletedAt)
        throw new ConflictException({
          code: 'PRODUCT_NOT_ARCHIVED',
          message: 'El producto no está archivado.',
        });
      const restaurant = await manager
        .getRepository(Restaurant)
        .findOneByOrFail({ id: restaurantId });
      const audit = await manager.getRepository(ProductDeletion).save({
        originalProductId: product!.id,
        restaurantId,
        categoryId: product!.categoryId,
        productName: product!.name,
        priceMinor: product!.priceMinor,
        currencyCode: restaurant.currencyCode,
        deletedBy: userId,
        deletedAt: new Date(),
        imagePublicId: product!.imagePublicId ?? null,
        imageCleanupPending: Boolean(product!.imagePublicId),
      });
      await manager.getRepository(Product).remove(product!);
      return audit;
    });
    let pending = result.imageCleanupPending;
    if (result.imagePublicId) {
      const removed = await this.cloudinaryService.removeRestaurantImage(
        restaurantId,
        result.imagePublicId,
      );
      pending = !removed;
      if (!pending)
        await this.productDeletionRepository.update(result.id, {
          imageCleanupPending: false,
        });
    }
    return {
      deletedProductId: productId,
      permanentlyDeleted: true,
      imageCleanupPending: pending,
    };
  }

  async restoreCategory(restaurantId: string, categoryId: string) {
    try {
      const category = await this.withLockedRestaurant(
        restaurantId,
        async (manager) => {
          const category = await this.findCategory(
            manager,
            restaurantId,
            categoryId,
          );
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

  async updateCategoryOrder(restaurantId: string, dto: UpdateCategoryOrderDto) {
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
        const activeIds = new Set(
          activeCategories.map((category) => category.id),
        );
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

  private async assertActiveCategory(
    restaurantId: string,
    categoryId: string,
  ): Promise<void> {
    const category = await this.categoryRepository.findOne({
      where: { id: categoryId, restaurantId },
    });
    if (!category || category.deletedAt) this.throwCategoryNotFound();
  }

  private validateProductImage(image?: { buffer: Buffer; size: number }): void {
    if (!image) return;
    if (image.size > 5 * 1024 * 1024)
      throw new ConflictException({
        code: 'PRODUCT_IMAGE_TOO_LARGE',
        message: 'La imagen no puede superar los 5 MB.',
      });
    const b = image.buffer;
    const jpeg =
      b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const png =
      b.length >= 8 &&
      b
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const webp =
      b.length >= 12 &&
      b.subarray(0, 4).toString('ascii') === 'RIFF' &&
      b.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!jpeg && !png && !webp)
      throw new ConflictException({
        code: 'INVALID_PRODUCT_IMAGE',
        message: 'La imagen debe ser un archivo JPEG, PNG o WebP válido.',
      });
  }

  private toProductResponse(
    product: Product,
    restaurant: Restaurant,
    category: Category,
  ) {
    return {
      id: product.id,
      name: product.name,
      description: product.description ?? null,
      priceMinor: product.priceMinor,
      currency: restaurant.currencyCode,
      isAvailable: product.isAvailable,
      image: product.imageUrl ?? null,
      category: {
        id: category.id,
        name: category.name,
        presetKey: category.presetKey ?? null,
      },
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    };
  }

  private toGuestProductResponse(
    product: Product,
    restaurant: Restaurant,
    category: Category,
  ) {
    return {
      id: product.id,
      name: product.name,
      description: product.description ?? null,
      priceMinor: product.priceMinor,
      currency: restaurant.currencyCode,
      image: product.imageUrl ?? null,
      category: {
        id: category.id,
        name: category.name,
      },
    };
  }

  private throwProductNotFound(): never {
    throw new NotFoundException({
      code: 'PRODUCT_NOT_FOUND',
      message: 'Producto no encontrado.',
    });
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

  private toGuestCategoryResponse(category: Category) {
    return {
      id: category.id,
      name: category.name,
      sortOrder: category.sortOrder,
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
