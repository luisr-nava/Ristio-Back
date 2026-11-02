import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from './user.entity.js';

@Index(['userId'])
@Index('UQ_email_verification_code_reservation', ['codeFingerprint'], {
  unique: true,
  where:
    '"codeFingerprint" IS NOT NULL AND "usedAt" IS NULL AND "invalidatedAt" IS NULL',
})
@Index('UQ_email_verification_active_user', ['userId'], {
  unique: true,
  where:
    '"activatedAt" IS NOT NULL AND "usedAt" IS NULL AND "invalidatedAt" IS NULL',
})
@Entity('email_verification_token')
export class EmailVerificationToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ name: 'tokenHash', unique: true })
  codeHash: string;

  @Column({ nullable: true })
  codeFingerprint?: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  activatedAt?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt?: Date;

  @Column({ type: 'timestamptz', nullable: true })
  invalidatedAt?: Date;

  @Column({ default: 0 })
  attemptCount: number;

  @Column({ default: false })
  isResend: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
