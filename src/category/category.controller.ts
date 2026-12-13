import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { CategoryService } from './category.service';
import { CategoryDto } from './dtos/cat.dto';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { OptionalAuthGuard } from 'src/common/Guards/optional-auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';

@Controller('api/category/')
export class CategoryController {
    constructor(private catService: CategoryService) { }

    @Post('')
    @Roles(UserRoles.ADMIN)
    @UseGuards(AuthGuard, Roleguard)
    addCatog(@Body() cat: CategoryDto) {
        return this.catService.creatCat(cat);
    }

    // Public: the course page needs the categories before anybody signs in; creating stays admin only
    @Get('all')
    @UseGuards(OptionalAuthGuard)
    getAll() {
        return this.catService.getAllCatogs();
    }
}
