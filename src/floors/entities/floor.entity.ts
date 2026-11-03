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
@Index('UQ_floor_active_name', ['restaurantId', 'normalizedName'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
@Index('UQ_floor_default', ['restaurantId', 'isDefault'], {
  unique: true,
  where: '"isDefault" = true',
})
@Entity('floor')
export class Floor {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) restaurantId: string;
  @ManyToOne(() => Restaurant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;
  @Column({ length: 80 }) name: string;
  @Column({ length: 160 }) normalizedName: string;
  @Column({ type: 'int' }) width: number;
  @Column({ type: 'int' }) height: number;
  @Column({ type: 'int' }) sortOrder: number;
  @Column({ default: false }) isDefault: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) deletedAt?: Date | null;
  @Column({ type: 'uuid', nullable: true }) deletedBy?: string | null;
}
