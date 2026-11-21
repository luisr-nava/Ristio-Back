import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { Account } from './account.entity.js';

export enum OrderKitchenStatus {
  UNCONFIRMED = 'UNCONFIRMED',
  PREPARING = 'PREPARING',
  READY = 'READY',
}

@Index('IDX_order_restaurant_created', ['restaurantId', 'createdAt'])
@Index('IDX_order_account', ['accountId'])
@Index('IDX_order_restaurant_fulfilled', ['restaurantId', 'fulfilledAt'])
@Entity('order')
export class Order {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) restaurantId: string;
  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;
  @Column({ type: 'uuid' }) accountId: string;
  @ManyToOne(() => Account, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'accountId' })
  account: Account;
  @Column({
    type: 'enum',
    enum: OrderKitchenStatus,
    default: OrderKitchenStatus.UNCONFIRMED,
  })
  kitchenStatus: OrderKitchenStatus;
  @Column({ type: 'timestamptz', nullable: true }) fulfilledAt?: Date | null;
  @Column({ type: 'varchar', nullable: true, length: 1000 }) notes?:
    string | null;
  @Column({ type: 'uuid', nullable: true }) createdBy?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
