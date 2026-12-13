import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { UpdatePurchaseStatusDto } from 'src/Purchase/dtos/status.dto';
import { AdminService } from './admin.service';
import { CategoryNameDto, CreateTeacherDto, HideCourseDto, SetRoleDto, SuspendDto, VerifyTeacherDto } from './admin.dto';

// Everything here is for admins only: the role is checked on the whole controller.
@Controller('api/admin/')
@Roles(UserRoles.ADMIN)
@UseGuards(AuthGuard, Roleguard)
export class AdminController {
  constructor(private admin: AdminService) {}

  @Get('stats')
  stats() { return this.admin.stats(); }

  // ---- transfers (manual payments)
  @Get('transfers')
  transfers(@Query() q: Record<string, string>) { return this.admin.listTransfers(q); }

  // the id is "12" for a course transfer and "book-12" for a book sale (the two tables number their rows separately)
  @Patch('transfers/:id')
  decide(@Param('id') id: string, @Body() body: UpdatePurchaseStatusDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.decideTransfer(id, body.status, p.id, body.reason);
  }

  // ---- users
  @Get('users')
  users(@Query() q: Record<string, string>) { return this.admin.listUsers(q); }

  @Patch('users/:id/role')
  setRole(@Param('id', ParseIntPipe) id: number, @Body() body: SetRoleDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.setRole(id, body.role, p.id);
  }

  @Patch('users/:id/suspend')
  suspend(@Param('id', ParseIntPipe) id: number, @Body() body: SuspendDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.setSuspended(id, body.suspended, p.id);
  }

  // a new password for a student who cannot reset one himself (no email). The answer carries it once.
  @Patch('users/:id/password')
  resetPassword(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.resetPassword(id, p.id);
  }

  @Delete('users/:id')
  deleteUser(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.deleteUser(id, p.id);
  }

  // ---- teachers
  // open a teacher account: name and phone (email optional). The answer carries the one-use setup link.
  @Post('teachers')
  createTeacher(@Body() body: CreateTeacherDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.createTeacher(body, p.id);
  }

  // a fresh setup link, for a teacher who never set a password or whose link expired
  @Post('teachers/:id/setup-link')
  @HttpCode(200)
  teacherSetupLink(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.teacherSetupLink(id, p.id);
  }

  @Get('teachers')
  teachers(@Query() q: Record<string, string>) { return this.admin.listTeachers(q); }

  // the "موثّق" mark on a teacher's public page: an admin grants it, an admin takes it back
  @Patch('teachers/:id/verify')
  verify(@Param('id', ParseIntPipe) id: number, @Body() body: VerifyTeacherDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.setTeacherVerified(id, body.verified, p.id);
  }

  // ---- courses
  @Get('courses')
  courses(@Query() q: Record<string, string>) { return this.admin.listCourses(q); }

  @Patch('courses/:id/visibility')
  hide(@Param('id', ParseIntPipe) id: number, @Body() body: HideCourseDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.setCourseHidden(id, body.hidden, p.id);
  }

  @Delete('courses/:id')
  deleteCourse(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.deleteCourse(id, p.id);
  }

  // ---- categories
  @Get('categories')
  categories() { return this.admin.listCategories(); }

  @Post('categories')
  addCategory(@Body() body: CategoryNameDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.addCategory(body.name, p.id);
  }

  @Patch('categories/:id')
  renameCategory(@Param('id', ParseIntPipe) id: number, @Body() body: CategoryNameDto, @Payload() p: paylodType.PayloadType) {
    return this.admin.renameCategory(id, body.name, p.id);
  }

  @Delete('categories/:id')
  deleteCategory(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.deleteCategory(id, p.id);
  }

  // ---- reviews
  @Get('reviews')
  reviews(@Query() q: Record<string, string>) { return this.admin.listReviews(q); }

  @Delete('reviews/:id')
  deleteReview(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.deleteReview(id, p.id);
  }

  // ---- teacher assistants
  @Get('assistants')
  assistants() { return this.admin.listAssistants(); }

  @Delete('assistants/:id')
  removeAssistant(@Param('id', ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.admin.removeAssistant(id, p.id);
  }

  // ---- log of admin actions
  @Get('logs')
  logs(@Query() q: Record<string, string>) { return this.admin.listLogs(q); }
}
