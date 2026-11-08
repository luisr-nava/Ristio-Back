import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Employee } from '../../employees/entities/employee.entity.js';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { User } from './user.entity.js';

export enum RefreshTokenSubjectType {
  OWNER = 'OWNER',
  STAFF = 'STAFF',
}

@Index('UQ_refresh_token_session_token_hash', ['tokenHash'], { unique: true })
@Index('IDX_refresh_token_session_owner', ['ownerId'])
@Index('IDX_refresh_token_session_employee', ['employeeId'])
@Index('IDX_refresh_token_session_expires_at', ['expiresAt'])
@Entity('refresh_token_sessions')
export class RefreshTokenSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: RefreshTokenSubjectType })
  subjectType: RefreshTokenSubjectType;

  @Column({ type: 'uuid', nullable: true })
  ownerId: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'ownerId' })
  owner: User | null;

  @Column({ type: 'uuid', nullable: true })
  employeeId: string | null;

  @ManyToOne(() => Employee, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'employeeId' })
  employee: Employee | null;

  @Column({ type: 'uuid', nullable: true })
  restaurantId: string | null;

  @ManyToOne(() => Restaurant, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restaurantId' })
  restaurant: Restaurant | null;

  @Column({ length: 128 })
  tokenHash: string;

  @Column({ type: 'int', nullable: true })
  employeeTokenVersion: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  replacedBySessionId: string | null;
}
