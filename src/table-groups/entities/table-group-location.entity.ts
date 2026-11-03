import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ServiceLocation } from '../../service-locations/entities/service-location.entity.js';
import { TableGroup } from './table-group.entity.js';

@Index(
  'UQ_table_group_locations_active_service_location',
  ['serviceLocationId'],
  {
    unique: true,
    where: '"releasedAt" IS NULL',
  },
)
@Index('IDX_table_group_locations_group_released', ['groupId', 'releasedAt'])
@Index('IDX_table_group_locations_service_location', ['serviceLocationId'])
@Entity('table_group_locations')
export class TableGroupLocation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  groupId: string;

  @ManyToOne(() => TableGroup, (group) => group.locations, {
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'groupId' })
  group: TableGroup;

  @Column({ type: 'uuid' })
  serviceLocationId: string;

  @ManyToOne(() => ServiceLocation, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'serviceLocationId' })
  serviceLocation: ServiceLocation;

  @CreateDateColumn({ type: 'timestamptz' })
  joinedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  releasedAt?: Date | null;
}
