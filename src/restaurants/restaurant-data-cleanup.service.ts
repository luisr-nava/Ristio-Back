import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  RefreshTokenSession,
  RefreshTokenSubjectType,
} from '../auth/entities/refresh-token-session.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { GuestIdempotencyKey } from '../idempotency/entities/guest-idempotency-key.entity.js';
import { Category } from '../menu/entities/category.entity.js';
import { Product } from '../menu/entities/product.entity.js';
import { ProductDeletion } from '../menu/entities/product-deletion.entity.js';
import { Account } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { ReservationLocation } from '../reservations/entities/reservation-location.entity.js';
import { Reservation } from '../reservations/entities/reservation.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import { TableGroupLocation } from '../table-groups/entities/table-group-location.entity.js';
import { TableGroup } from '../table-groups/entities/table-group.entity.js';

@Injectable()
export class RestaurantDataCleanupService {
  async deleteRestaurantData(manager: EntityManager, restaurantId: string) {
    const [products, productDeletions] = await Promise.all([
      manager.getRepository(Product).find({
        select: { imagePublicId: true },
        where: { restaurantId },
      }),
      manager.getRepository(ProductDeletion).find({
        select: { imagePublicId: true },
        where: { restaurantId },
      }),
    ]);

    await manager
      .getRepository(RefreshTokenSession)
      .createQueryBuilder()
      .delete()
      .where('"subjectType" = :subjectType', {
        subjectType: RefreshTokenSubjectType.STAFF,
      })
      .andWhere('"restaurantId" = :restaurantId', { restaurantId })
      .execute();
    await manager.getRepository(GuestIdempotencyKey).delete({ restaurantId });

    await manager
      .getRepository(ReservationLocation)
      .createQueryBuilder()
      .delete()
      .where(
        '"reservationId" IN (SELECT "id" FROM "reservation" WHERE "restaurantId" = :restaurantId)',
        { restaurantId },
      )
      .execute();
    await manager.getRepository(Reservation).delete({ restaurantId });

    await manager
      .getRepository(TableGroupLocation)
      .createQueryBuilder()
      .delete()
      .where(
        '"groupId" IN (SELECT "id" FROM "table_groups" WHERE "restaurantId" = :restaurantId)',
        { restaurantId },
      )
      .execute();
    await manager.getRepository(TableGroup).delete({ restaurantId });

    await manager
      .getRepository(OrderItem)
      .createQueryBuilder()
      .delete()
      .where(
        '"orderId" IN (SELECT "id" FROM "order" WHERE "restaurantId" = :restaurantId)',
        { restaurantId },
      )
      .execute();
    await manager.getRepository(Order).delete({ restaurantId });

    await manager
      .getRepository(AccountLocation)
      .createQueryBuilder()
      .delete()
      .where(
        '"accountId" IN (SELECT "id" FROM "account" WHERE "restaurantId" = :restaurantId)',
        { restaurantId },
      )
      .execute();
    await manager.getRepository(Account).delete({ restaurantId });

    await manager
      .getRepository(BarSeat)
      .createQueryBuilder()
      .delete()
      .where(
        '"barId" IN (SELECT "id" FROM "service_location" WHERE "restaurantId" = :restaurantId)',
        { restaurantId },
      )
      .execute();
    await manager.getRepository(ServiceLocation).delete({ restaurantId });

    await manager.getRepository(Employee).delete({ restaurantId });
    await manager.getRepository(Floor).delete({ restaurantId });
    await manager.getRepository(ProductDeletion).delete({ restaurantId });
    await manager.getRepository(Product).delete({ restaurantId });
    await manager.getRepository(Category).delete({ restaurantId });

    return {
      imagePublicIds: [...products, ...productDeletions]
        .map((product) => product.imagePublicId)
        .filter((imagePublicId): imagePublicId is string =>
          Boolean(imagePublicId),
        ),
    };
  }
}
