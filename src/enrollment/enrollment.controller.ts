import { BadRequestException, Body, Controller, Get, Patch, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { EnrollmentService } from './enrollment.service';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { Roleguard } from 'src/common/Guards/role.guard';
import { EnrollmentStatus } from 'src/utils/enums/enroll.enum';
import { CancelSubscriptionDto } from './dtos/cancel-subscription.dto';

@Controller('api/enrollment/')
export class EnrollmentController {
    constructor(private enrollService: EnrollmentService) { }

    @Get('my_enrollments')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    getEnrolledCourses(@Payload() payload: paylodType.PayloadType,@Query('status') status:EnrollmentStatus) {
        if(status!==undefined&&!Object.values(EnrollmentStatus).includes(status)) throw new BadRequestException('Invalid status');
        return this.enrollService.getStudentCourses(payload.id,status);
    }


    @Get('suggestedCourses')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    getSuggestd(@Payload() payload: paylodType.PayloadType) {
    return this.enrollService.getCommonCategory(payload.id);
    }

    @Get('students/:courseId')
    @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
    @UseGuards(AuthGuard, Roleguard)
    getStudentsEnroll(@Param('courseId', new ParseIntPipe) courseId: number, @Payload() payload: paylodType.PayloadType) {
        return this.enrollService.getCourseStudentsFor(courseId, payload.id, payload.role);
    }


    // the course's teacher (or an admin) stops a student from opening the course, e.g. after a leaked video
    @Patch('suspend/:courseId/:studentId')
    @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
    @UseGuards(AuthGuard, Roleguard)
    suspendStudent(@Param('courseId', new ParseIntPipe) courseId: number, @Param('studentId', new ParseIntPipe) studentId: number, @Payload() payload: paylodType.PayloadType) {
        return this.enrollService.setSuspended(courseId, studentId, payload.id, payload.role, true);
    }

    @Patch('unsuspend/:courseId/:studentId')
    @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
    @UseGuards(AuthGuard, Roleguard)
    unsuspendStudent(@Param('courseId', new ParseIntPipe) courseId: number, @Param('studentId', new ParseIntPipe) studentId: number, @Payload() payload: paylodType.PayloadType) {
        return this.enrollService.setSuspended(courseId, studentId, payload.id, payload.role, false);
    }

    // the course's teacher takes back a subscription he had accepted (money never arrived, a copied receipt,
    // a refund): the access goes, the accepted requests read as refused with his reason, and the student
    // can ask to join again. A suspension is not this: it keeps everything and only closes the door.
    @Patch('cancel/:courseId/:studentId')
    @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
    @UseGuards(AuthGuard, Roleguard)
    cancelSubscription(
        @Param('courseId', new ParseIntPipe) courseId: number,
        @Param('studentId', new ParseIntPipe) studentId: number,
        @Body() body: CancelSubscriptionDto,
        @Payload() payload: paylodType.PayloadType) {
        return this.enrollService.cancelSubscription(courseId, studentId, payload.id, payload.role, body.reason);
    }

    @Get('isStudentEnroll/:courseId')
    @UseGuards(AuthGuard)
    isStudentEnrolls(@Param('courseId', new ParseIntPipe) courseId: number, @Payload() payload: paylodType.PayloadType) {
        return this.enrollService.verifyStudentEnrollment(payload.id, courseId);
    }


    @Get('course/studentsCount/:courseId')
    @UseGuards(AuthGuard)
    getStudentsCount(@Param('courseId', new ParseIntPipe) courseId: number) {
        return this.enrollService.getCourseStdentsCount(courseId);
    }

    // count of studets belong  to instraactor
    @Get('instractor/studentsCount')
    @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard, Roleguard)
    getInstractorStudents(@Payload() payload: paylodType.PayloadType) {
        return this.enrollService.getStudentsCountWithInstractor(payload.id);
    }




}
