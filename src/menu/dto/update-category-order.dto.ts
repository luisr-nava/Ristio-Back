import { IsArray, IsUUID } from 'class-validator';

export class UpdateCategoryOrderDto {
  @IsArray()
  @IsUUID('4', { each: true })
  categoryIds: string[];
}
