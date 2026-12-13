import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { SectionDto } from './dtos/section.dto';
import { UpdateSectionDto } from './dtos/update.dto';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { OptionalAuthGuard } from 'src/common/Guards/optional-auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { SectionService } from './section.service';

@Controller('api/section/')
export class SectionController {
    constructor(
        private sectionService:SectionService
    ){

    }

    @Post('')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard,Roleguard)
    add(@Body() body:SectionDto,@Payload() payload:paylodType.PayloadType){
     return  this.sectionService.addSection(body,payload.id);
    }
    
     // Public for a published course: a visitor sees the units and their prices before signing up.
    // A token still adds what that person owns or bought; the lessons themselves stay behind a login.
    @Get('sections/:id')
    @UseGuards(OptionalAuthGuard)
    getAll(@Param('id',new ParseIntPipe) id:number,
    @Query('pageNumber') pageNumber:number,@Payload() payload:paylodType.PayloadType){
     return  this.sectionService.getCourseSections(id,payload?.id,pageNumber,payload?.role);
    }

    @Patch('update/:id')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard,Roleguard)
    update(@Param('id',new ParseIntPipe) id:number,@Body() body:UpdateSectionDto,@Payload() payload:paylodType.PayloadType){
    return  this.sectionService.updateSection(body,id,payload.id);
    }

    // the teacher's deleted units of a course (they can be restored)
    @Get('deleted/:courseId')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard,Roleguard)
    deleted(@Param('courseId',new ParseIntPipe) courseId:number,@Payload() payload:paylodType.PayloadType){
    return  this.sectionService.getDeletedSections(courseId,payload.id);
    }

    @Post('restore/:id')
    @HttpCode(HttpStatus.OK)
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard,Roleguard)
    restore(@Param('id',new ParseIntPipe) id:number,@Payload() payload:paylodType.PayloadType){
    return  this.sectionService.restoreSection(id,payload.id);
    }

     @Delete('delete/:id')
    @Roles(UserRoles.INSTRACTOR)
    @UseGuards(AuthGuard,Roleguard)
    delete(@Param('id',new ParseIntPipe) id:number,@Payload() payload:paylodType.PayloadType){
    return  this.sectionService.deleteSection(id,payload.id);
    }

}
