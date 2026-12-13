import { IsBoolean, IsEnum, IsNotEmpty, IsString, Length } from 'class-validator';
import { UserRoles } from 'src/utils/enums/userRole.enum';

export class SetRoleDto {
  @IsEnum(UserRoles)
  role!: UserRoles;
}

export class SuspendDto {
  @IsBoolean()
  suspended!: boolean;
}

export class VerifyTeacherDto {
  @IsBoolean()
  verified!: boolean;
}

export class HideCourseDto {
  @IsBoolean()
  hidden!: boolean;
}

// An admin opens a teacher account: the teacher sets his own password through a one-use link.
export { CreateTeacherDto } from 'src/User/user/Dtos/create-teacher.dto';

export class CategoryNameDto {
  @IsNotEmpty()
  @IsString()
  @Length(2, 100)
  name!: string;
}
