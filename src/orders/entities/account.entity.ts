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

export enum AccountServiceType {
  DINE_IN = 'DINE_IN',
  TAKEAWAY = 'TAKEAWAY',
  DELIVERY = 'DELIVERY',
}

export enum AccountStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export enum WaiterCallStatus {
  NONE = 'NONE',
  PENDING = 'PENDING',
  ATTENDED = 'ATTENDED',
}

@Index('IDX_account_restaurant_status', ['restaurantId', 'status'])
@Index('IDX_account_restaurant_service_type', ['restaurantId', 'serviceType'])
@Entity('account')
export class Account {
  @PrimaryGeneratedColumn('uuid') id: string;

  @Column({ type: 'uuid' }) restaurantId: string;
  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;

  @Column({ type: 'enum', enum: AccountServiceType })
  serviceType: AccountServiceType;
  @Column({ type: 'enum', enum: AccountStatus, default: AccountStatus.OPEN })
  status: AccountStatus;
  @Column({
    type: 'enum',
    enum: WaiterCallStatus,
    default: WaiterCallStatus.NONE,
  })
  waiterCallStatus: WaiterCallStatus;
  @Column({ type: 'varchar', nullable: true, length: 120 }) customerReference?:
    string | null;
  @Column({ type: 'varchar', nullable: true, length: 254 }) contactName?:
    string | null;
  @Column({ type: 'varchar', nullable: true, length: 64 }) contactPhone?:
    string | null;
  @Column({ type: 'varchar', nullable: true, length: 500 }) deliveryAddress?:
    string | null;
  @Column({ type: 'uuid', nullable: true }) openedBy?: string | null;
  @Column({ type: 'uuid', nullable: true }) closedBy?: string | null;
  @Column({ type: 'int', nullable: true }) finalTotalMinor?: number | null;
  @Column({ type: 'varchar', nullable: true, length: 3 }) finalCurrencyCode?:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) closedAt?: Date | null;
}
