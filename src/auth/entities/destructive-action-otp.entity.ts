import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export enum DestructiveAction {
  RESET_RESTAURANT_DATA = 'RESET_RESTAURANT_DATA',
  DELETE_ACCOUNT = 'DELETE_ACCOUNT',
}

@Index('IDX_destructive_action_otp_owner_action_generated', [
  'ownerId',
  'action',
  'generatedAt',
])
@Entity('destructive_action_otps')
export class DestructiveActionOtp {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  ownerId: string;

  @Column({ type: 'enum', enum: DestructiveAction })
  action: DestructiveAction;

  @Column({ length: 64 })
  codeHash: string;

  @Column({ type: 'timestamptz' })
  generatedAt: Date;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deliveryFailedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  invalidatedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  blockedAt: Date | null;

  @Column({ type: 'int', default: 0 })
  failedAttempts: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
