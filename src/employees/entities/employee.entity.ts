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
import type { OpeningHourDay } from '../../restaurants/entities/restaurant.entity.js';

export type EmployeeShifts = Array<{
  day: OpeningHourDay;
  periods: Array<{
    id?: string;
    start: string;
    end: string;
    isEnabled?: boolean;
  }>;
}>;

export enum EmployeeRole {
  WAITER = 'WAITER',
  KITCHEN = 'KITCHEN',
}
@Index(
  'UQ_employee_active_email_per_restaurant',
  ['restaurantId', 'normalizedEmail'],
  { unique: true, where: '"deletedAt" IS NULL' },
)
@Entity('employee')
export class Employee {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) restaurantId: string;
  @ManyToOne(() => Restaurant, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant;
  @Column({ length: 80 }) firstName: string;
  @Column({ length: 80 }) lastName: string;
  @Column({ length: 254 }) email: string;
  @Column({ length: 254 }) normalizedEmail: string;
  @Column() passwordHash: string;
  @Column({ type: 'enum', enum: EmployeeRole }) role: EmployeeRole;
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  shifts: EmployeeShifts;
  @Column({ default: true }) isActive: boolean;
  @Column({ type: 'int', default: 0 }) tokenVersion: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) deletedAt?: Date | null;
  @Column({ type: 'uuid', nullable: true }) deletedBy?: string | null;
}
