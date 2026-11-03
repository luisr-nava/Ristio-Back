import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { Category } from './category.entity.js';

@Entity('product')
export class Product {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) restaurantId: string;
  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;
  @Column({ type: 'uuid' }) categoryId: string;
  @ManyToOne(() => Category, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'categoryId' })
  category: Category;
  @Column({ length: 120 }) name: string;
  @Column({ type: 'varchar', nullable: true, length: 1000 }) description?:
    string | null;
  @Column({ type: 'int' }) priceMinor: number;
  @Column({ default: true }) isAvailable: boolean;
  @Column({ type: 'varchar', nullable: true, length: 2048 }) imageUrl?:
    string | null;
  @Column({ type: 'varchar', nullable: true, length: 512 }) imagePublicId?:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) deletedAt?: Date | null;
  @Column({ type: 'uuid', nullable: true }) deletedBy?: string | null;
}
