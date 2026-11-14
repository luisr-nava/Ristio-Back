import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export enum GuestIdempotencyOperation {
  SESSION = 'SESSION',
  ORDER = 'ORDER',
}

@Index(
  'UQ_guest_idempotency_key_scope',
  ['operation', 'restaurantId', 'scopeId', 'keyHash'],
  { unique: true },
)
@Index('IDX_guest_idempotency_key_expires_at', ['expiresAt'])
@Entity('guest_idempotency_key')
export class GuestIdempotencyKey {
  @PrimaryGeneratedColumn('uuid') id: string;

  @Column({
    type: 'enum',
    enum: GuestIdempotencyOperation,
    enumName: 'guest_idempotency_operation_enum',
  })
  operation: GuestIdempotencyOperation;

  @Column({ type: 'uuid' }) restaurantId: string;

  @Column({ type: 'uuid' }) scopeId: string;

  @Column({ type: 'varchar', length: 64 }) keyHash: string;

  @Column({ type: 'varchar', length: 64 }) payloadHash: string;

  @Column({ type: 'uuid' }) resourceId: string;

  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;

  @Column({ type: 'timestamptz' }) expiresAt: Date;
}
