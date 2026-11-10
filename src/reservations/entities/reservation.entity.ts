import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { ServiceLocation } from '../../service-locations/entities/service-location.entity.js';
import { ReservationLocation } from './reservation-location.entity.js';

export enum ReservationStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  SEATED = 'SEATED',
  CANCELLED = 'CANCELLED',
  COMPLETED = 'COMPLETED',
  NO_SHOW = 'NO_SHOW',
}

@Index('IDX_reservation_restaurant_interval', [
  'restaurantId',
  'startAt',
  'endAt',
])
@Index('IDX_reservation_location_interval', [
  'serviceLocationId',
  'startAt',
  'endAt',
])
@Entity('reservation')
export class Reservation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  restaurantId: string;

  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;

  @Column({ type: 'uuid' })
  serviceLocationId: string;

  @ManyToOne(() => ServiceLocation, {
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'serviceLocationId' })
  serviceLocation: ServiceLocation;

  @OneToMany(() => ReservationLocation, (location) => location.reservation)
  locations: ReservationLocation[];

  @Column({ type: 'varchar', length: 120 })
  customerName: string;

  @Column({ type: 'varchar', nullable: true, length: 64 })
  customerPhone?: string | null;

  @Column({ type: 'int' })
  partySize: number;

  @Column({ type: 'timestamptz' })
  startAt: Date;

  @Column({ type: 'timestamptz' })
  endAt: Date;

  @Column({ type: 'enum', enum: ReservationStatus })
  status: ReservationStatus;

  @Column({ type: 'varchar', nullable: true, length: 1000 })
  notes?: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;
}
