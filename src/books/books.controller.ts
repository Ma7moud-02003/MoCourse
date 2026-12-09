import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { BooksService } from './books.service';
import { CreateBookDto } from './dtos/book.dto';

// مكتبة الكتب: teachers add books, every logged-in user reads them.
@Controller('api/books')
export class BooksController {
  constructor(private readonly booksService: BooksService) {}

  // the teacher puts a book in the library
  @Post('')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  create(@Body() body: CreateBookDto, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.create(payload.id, body);
  }

  // the teacher's own books
  @Get('mine')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  listMine(@Payload() payload: paylodType.PayloadType) {
    return this.booksService.listMine(payload.id);
  }

  // the library: any logged-in user
  @Get('')
  @UseGuards(AuthGuard)
  list() {
    return this.booksService.list();
  }

  // one book, with the PDF address for the reader
  @Get(':id')
  @UseGuards(AuthGuard)
  getOne(@Param('id', ParseIntPipe) id: number) {
    return this.booksService.getOne(id);
  }

  @Delete(':id')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.remove(id, payload.id, payload.role);
  }
}
