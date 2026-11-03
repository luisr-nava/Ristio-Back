import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Product } from '../../menu/entities/product.entity.js';
import { Account } from './account.entity.js';
import { Order } from './order.entity.js';

@Index('IDX_order_item_order', ['orderId'])
@Index('IDX_order_item_account', ['accountId'])
@Entity('order_item')
export class OrderItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) orderId: string;
  @ManyToOne(() => Order, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'orderId' })
  order: Order;
  @Column({ type: 'uuid' }) productId: string;
  @ManyToOne(() => Product, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'productId' })
  product: Product;
  @Column({ type: 'uuid' }) accountId: string;
  @ManyToOne(() => Account, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'accountId' })
  account: Account;
  @Column({ length: 120 }) productName: string;
  @Column({ type: 'int' }) unitPriceMinor: number;
  @Column({ length: 3 }) currencyCode: string;
  @Column({ type: 'int' }) quantity: number;
  @Column({ type: 'varchar', nullable: true, length: 1000 }) notes?:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
