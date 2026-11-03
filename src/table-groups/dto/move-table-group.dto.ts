import { IsDefined, IsInt } from 'class-validator';

export class MoveTableGroupDto {
  @IsDefined()
  @IsInt()
  deltaX: number;

  @IsDefined()
  @IsInt()
  deltaY: number;
}
