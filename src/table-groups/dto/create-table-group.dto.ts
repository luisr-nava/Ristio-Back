import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class CreateTableGroupDto {
  @IsUUID('4')
  floorId: string;

  @IsOptional()
  @IsUUID('4')
  primaryLocationId?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  locationIds: string[];
}
