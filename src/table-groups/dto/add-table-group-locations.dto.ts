import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class AddTableGroupLocationsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  locationIds: string[];

  @IsOptional()
  @IsUUID('4')
  primaryLocationId?: string;
}
