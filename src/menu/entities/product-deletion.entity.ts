import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
@Entity('product_deletions')
export class ProductDeletion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column({ type: 'uuid' }) originalProductId: string;
  @Column({ type: 'uuid' }) restaurantId: string;
  @Column({ type: 'uuid' }) categoryId: string;
  @Column({ length: 120 }) productName: string;
  @Column({ type: 'int' }) priceMinor: number;
  @Column({ length: 3 }) currencyCode: string;
  @Column({ type: 'uuid' }) deletedBy: string;
  @Column({ type: 'timestamptz' }) deletedAt: Date;
  @Column({ type: 'varchar', nullable: true, length: 512 }) imagePublicId?:
    string | null;
  @Column({ default: false }) imageCleanupPending: boolean;
}
