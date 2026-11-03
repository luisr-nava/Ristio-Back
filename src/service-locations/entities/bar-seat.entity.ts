import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ServiceLocation } from './service-location.entity.js';

@Check('CHK_bar_seats_seat_number_positive', '"seatNumber" > 0')
@Index('UQ_bar_seats_active_number', ['barId', 'seatNumber'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
@Index('IDX_bar_seats_bar_deleted', ['barId', 'deletedAt'])
@Entity('bar_seats')
export class BarSeat {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  barId: string;

  @ManyToOne(() => ServiceLocation, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'barId' })
  bar: ServiceLocation;

  @Column({ type: 'int' })
  seatNumber: number;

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
