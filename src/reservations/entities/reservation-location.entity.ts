import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ServiceLocation } from '../../service-locations/entities/service-location.entity.js';
import { Reservation } from './reservation.entity.js';
import type { Relation } from 'typeorm';

@Index('IDX_reservation_locations_service_location_reservation', [
  'serviceLocationId',
  'reservationId',
])
@Entity('reservation_locations')
export class ReservationLocation {
  @PrimaryColumn({ type: 'uuid' })
  reservationId: string;

  @ManyToOne(() => Reservation, (reservation) => reservation.locations, {
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'reservationId' })
  reservation: Relation<Reservation>;

  @PrimaryColumn({ type: 'uuid' })
  serviceLocationId: string;

  @ManyToOne(() => ServiceLocation, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'serviceLocationId' })
  serviceLocation: ServiceLocation;
}
