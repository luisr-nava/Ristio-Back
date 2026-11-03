import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { BarSeat } from '../../service-locations/entities/bar-seat.entity.js';
import { ServiceLocation } from '../../service-locations/entities/service-location.entity.js';
import { Account } from './account.entity.js';

@Index('IDX_account_location_account', ['accountId'])
@Index('IDX_account_location_service_location', ['serviceLocationId'])
@Index('IDX_account_location_bar_seat', ['barSeatId'])
@Entity('account_location')
export class AccountLocation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) accountId: string;
  @ManyToOne(() => Account, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'accountId' })
  account: Account;
  @Column({ type: 'uuid', nullable: true }) serviceLocationId?: string | null;
  @ManyToOne(() => ServiceLocation, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'serviceLocationId' })
  serviceLocation?: ServiceLocation | null;
  @Column({ type: 'uuid', nullable: true }) barSeatId?: string | null;
  @ManyToOne(() => BarSeat, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'barSeatId' })
  barSeat?: BarSeat | null;
}
