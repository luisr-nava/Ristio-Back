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
import { Employee } from '../../employees/entities/employee.entity.js';
import { Floor } from '../../floors/entities/floor.entity.js';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';

export enum ServiceLocationType {
  TABLE = 'TABLE',
  BAR = 'BAR',
}

export enum ServiceLocationShape {
  SQUARE = 'SQUARE',
  ROUND = 'ROUND',
  RECTANGLE = 'RECTANGLE',
}

@Index('UQ_service_location_active_name', ['floorId', 'normalizedName'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
@Index('UQ_service_location_qr_token', ['qrToken'], {
  unique: true,
  where: '"qrToken" IS NOT NULL',
})
@Index('IDX_service_location_restaurant_deleted', ['restaurantId', 'deletedAt'])
@Index('IDX_service_location_floor_deleted', ['floorId', 'deletedAt'])
@Entity('service_location')
export class ServiceLocation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  restaurantId: string;

  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;

  @Column({ type: 'uuid' })
  floorId: string;

  @ManyToOne(() => Floor, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'floorId' })
  floor: Floor;

  @Column({ length: 80 })
  name: string;

  @Column({ length: 80 })
  normalizedName: string;

  @Column({ type: 'enum', enum: ServiceLocationType })
  type: ServiceLocationType;

  @Column({ type: 'int', nullable: true })
  capacity: number | null;

  @Column({ type: 'enum', enum: ServiceLocationShape })
  shape: ServiceLocationShape;

  @Column({ type: 'int' })
  positionX: number;

  @Column({ type: 'int' })
  positionY: number;

  @Column({ type: 'int' })
  width: number;

  @Column({ type: 'int' })
  height: number;

  @Column({ type: 'int', default: 0 })
  rotation: number;

  @Column({ type: 'uuid', nullable: true })
  assignedWaiterId?: string | null;

  @ManyToOne(() => Employee, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assignedWaiterId' })
  assignedWaiter?: Employee | null;

  @Column({ type: 'varchar', nullable: true, length: 255 })
  qrToken?: string | null;

  @Column({ default: true })
  isEnabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;

  @Column({ type: 'uuid', nullable: true })
  deletedBy?: string | null;
}
