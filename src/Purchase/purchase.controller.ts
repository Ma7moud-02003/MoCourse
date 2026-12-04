import { MAX_PAYMENT_PROOF_BYTES } from 'src/utils/upload-validation';
import {
    Body, Controller, Get, Param,
    ParseIntPipe, Patch, Post, Query, UploadedFile,
    UseGuards, UseInterceptors
} from '@nestjs/common';

import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { PurchaseService } from './purchase.service';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { ConfirmCheckoutDto } from './dtos/confirm.dto';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { UpdatePurchaseStatusDto } from './dtos/status.dto';
import { TeacherAssistantService } from 'src/teacher-assistant/teacher-assistant.service';
import { FileInterceptor } from '@nestjs/platform-express';


@Controller('api/buy/')
export class PurchaseController {
    constructor(
        private purServise: PurchaseService,
        private assistants: TeacherAssistantService
    ) { }

    @Post(':id')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    buy(@Param('id', new ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType, @Query('sectionId', new ParseIntPipe({ optional: true })) sectionId?: number) {
        return this.purServise.buyCourse(payload.id, id, sectionId)
    }

    @Patch('confirm/:id')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    @UseInterceptors(FileInterceptor('thumbnail', { limits: { fileSize: MAX_PAYMENT_PROOF_BYTES } }))
    confirmCheckout(@Param('id', new ParseIntPipe()) id: number
        , @Body() body: ConfirmCheckoutDto, @UploadedFile() file: any
        , @Payload() payload: paylodType.PayloadType
        , @Query('sectionId', new ParseIntPipe({ optional: true })) sectionId?: number) {
        return this.purServise.confirmCheckOut(id, body, payload.id, file, sectionId);
    }


    // the student's own request status for one course (NONE / PENDING / WAITING_APPROVAL / PAID / FAILED)
    @Get('status/:courseId')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    myStatus(@Param('courseId', new ParseIntPipe()) courseId: number, @Payload() payload: paylodType.PayloadType, @Query('sectionId', new ParseIntPipe({ optional: true })) sectionId?: number) {
        return this.purServise.getMyPurchaseStatus(payload.id, courseId, sectionId);
    }

    // all the student's purchase requests
    @Get('my')
    @Roles(UserRoles.STUDENT)
    @UseGuards(AuthGuard, Roleguard)
    myRequests(@Payload() payload: paylodType.PayloadType, @Query('status') status?: StatusEnum) {
        return this.purServise.getMyPurchases(payload.id, status);
    }

    // every proof submitted to this teacher today (Cairo time), with the day's totals
    // (a teacher's assistant sees the same list for his teacher)
    @Get('today')
    @Roles(UserRoles.INSTRACTOR, UserRoles.STUDENT, UserRoles.ASSISTANT)
    @UseGuards(AuthGuard, Roleguard)
    async getTodayTransfers(@Payload() payload: paylodType.PayloadType) {
        return this.purServise.getTodayTransfers(await this.assistants.resolveTeacherId(payload));
    }

    @Get('myPurchases')
    @Roles(UserRoles.INSTRACTOR, UserRoles.STUDENT, UserRoles.ASSISTANT)
    @UseGuards(AuthGuard, Roleguard)
    async getInsPurchase(@Payload() payload: paylodType.PayloadType,
        @Query('status') status: StatusEnum) {
        return this.purServise.getInsPurchase(await this.assistants.resolveTeacherId(payload), status);
    }

    @Patch('update/:id')
    @Roles(UserRoles.INSTRACTOR, UserRoles.STUDENT, UserRoles.ASSISTANT)
    @UseGuards(AuthGuard, Roleguard)
    async updateStatusByIns(@Payload() payload: paylodType.PayloadType, @Body() body: UpdatePurchaseStatusDto, @Param('id', ParseIntPipe) id: number) {
        // the teacher id comes from the database link for an assistant; the decision is recorded under the caller's own id
        return this.purServise.updatPurchaseStatus(id, body.status, await this.assistants.resolveTeacherId(payload), payload.id, body.reason);
    }


    // get count of purchase belong to instractor
    @Get('myPurchasesCount')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard, Roleguard)
    getMyPurshaseNum(@Payload() payload: paylodType.PayloadType) {
        return this.purServise.getPurchaseNum(payload.id);
    }

    // get count of purchase belong to instractor
    @Get('totalProfite')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard, Roleguard)
    getTotalMony(@Payload() payload: paylodType.PayloadType,
    ) {
        return this.purServise.getTotalProfite(payload.id);
    }



}
