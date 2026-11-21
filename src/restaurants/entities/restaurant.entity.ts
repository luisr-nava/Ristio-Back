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
import { User } from '../../auth/entities/user.entity.js';

export const OPENING_HOUR_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

export type OpeningHourDay = (typeof OPENING_HOUR_DAYS)[number];
export type OpeningHours = Array<{
  day: OpeningHourDay;
  periods: Array<{
    id?: string;
    name?: string;
    start: string;
    end: string;
    isEnabled?: boolean;
  }>;
}>;

@Index(['ownerId'], { unique: true })
@Index(['employeeLoginUuid'], { unique: true })
@Entity('restaurant')
export class Restaurant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  employeeLoginUuid: string;

  @Column()
  name: string;

  @Column({ length: 2 })
  countryCode: string;

  @Column({ length: 3 })
  currencyCode: string;

  @Column()
  timezone: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  openingHours: OpeningHours;

  @Column({ type: 'varchar', nullable: true, length: 500 })
  address?: string | null;

  @Column({ type: 'varchar', nullable: true, length: 32 })
  phone?: string | null;

  @Column({ type: 'varchar', nullable: true, length: 254 })
  businessEmail?: string | null;

  @Column({ type: 'varchar', nullable: true, length: 100 })
  taxId?: string | null;

  @Column({ type: 'varchar', nullable: true, length: 2048 })
  imageUrl?: string | null;

  @Column({ type: 'varchar', nullable: true, length: 512 })
  imagePublicId?: string | null;

  @Column({ type: 'uuid' })
  ownerId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ownerId' })
  owner: User;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
