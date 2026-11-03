import { ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

export class CreateTableGroupDto {
  @IsUUID('4')
  floorId: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  locationIds: string[];
}
