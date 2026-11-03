import { Equals } from 'class-validator';
export class PermanentDeleteProductDto {
  @Equals(true) confirm: true;
}
