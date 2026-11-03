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
import { Floor } from '../../floors/entities/floor.entity.js';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { TableGroupLocation } from './table-group-location.entity.js';

@Index('IDX_table_groups_restaurant_floor_dissolved', [
  'restaurantId',
  'floorId',
  'dissolvedAt',
])
@Entity('table_groups')
export class TableGroup {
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

  @Column({ type: 'uuid' })
  createdBy: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  dissolvedAt?: Date | null;

  @Column({ type: 'uuid', nullable: true })
  dissolvedBy?: string | null;

  @OneToMany(() => TableGroupLocation, (location) => location.group)
  locations: TableGroupLocation[];
}
