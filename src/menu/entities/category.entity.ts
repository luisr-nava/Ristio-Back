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

@Index(
  'UQ_category_active_name_per_restaurant',
  ['restaurantId', 'normalizedName'],
  {
    unique: true,
    where: '"deletedAt" IS NULL',
  },
)
@Index('UQ_category_preset_per_restaurant', ['restaurantId', 'presetKey'], {
  unique: true,
})
@Index('IDX_category_restaurant_sort_order', ['restaurantId', 'sortOrder'])
@Entity('category')
export class Category {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  restaurantId: string;

  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;

  @Column({ length: 80 })
  name: string;

  @Column({ length: 160 })
  normalizedName: string;

  @Column({ type: 'varchar', nullable: true, length: 80 })
  presetKey?: string | null;

  @Column({ type: 'int' })
  sortOrder: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;

  @Column({ type: 'uuid', nullable: true })
  deletedBy?: string | null;
}
