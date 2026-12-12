import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { MAX_PAYMENT_PROOF_BYTES } from 'src/utils/upload-validation';
import { BooksService } from './books.service';
import { BookPurchaseService } from './book-purchase.service';
import { CreateBookDto, UpdateBookDto } from './dtos/book.dto';
import { ConfirmCheckoutDto } from 'src/Purchase/dtos/confirm.dto';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { UpdatePurchaseStatusDto } from 'src/Purchase/dtos/status.dto';

// مكتبة الكتب: teachers add books to one of their courses, the students of that course read them.
@Controller('api/books')
export class BooksController {
  constructor(
    private readonly booksService: BooksService,
    private readonly purchases: BookPurchaseService,
  ) {}

  // the teacher puts a book in the library, on one of his courses, with an optional price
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

  // the library: only the books of the courses the caller is in
  @Get('')
  @UseGuards(AuthGuard)
  list(@Payload() payload: paylodType.PayloadType) {
    return this.booksService.list(payload);
  }

  // where a student sends the money for one paid book (the book's teacher's numbers)
  @Get(':id/paymentinfo')
  @Roles(UserRoles.STUDENT)
  @UseGuards(AuthGuard, Roleguard)
  paymentInfo(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.paymentInfoForStudent(id, payload.id);
  }

  // the student asks to buy a paid book
  @Post(':id/buy')
  @Roles(UserRoles.STUDENT)
  @UseGuards(AuthGuard, Roleguard)
  buy(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.purchases.buy(id, payload.id);
  }

  // the proof of the transfer: how he paid, the transfer number, and the screenshot
  @Patch(':id/buy/confirm')
  @Roles(UserRoles.STUDENT)
  @UseGuards(AuthGuard, Roleguard)
  @UseInterceptors(FileInterceptor('thumbnail', { limits: { fileSize: MAX_PAYMENT_PROOF_BYTES } }))
  confirm(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ConfirmCheckoutDto,
    @UploadedFile() file: any,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.purchases.confirm(id, body, payload.id, file);
  }

  // where his request for this book stands
  @Get(':id/buy/status')
  @Roles(UserRoles.STUDENT)
  @UseGuards(AuthGuard, Roleguard)
  buyStatus(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.purchases.status(id, payload.id);
  }

  // the teacher changes a book: its course, its price, its title or description
  @Patch(':id')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  update(@Param('id', ParseIntPipe) id: number, @Body() body: UpdateBookDto, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.update(id, body, payload.id, payload.role);
  }

  // one book, with the PDF address for the reader (a paid book he has not bought comes back locked)
  @Get(':id')
  @UseGuards(AuthGuard)
  getOne(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.getOne(id, payload);
  }

  @Delete(':id')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.booksService.remove(id, payload.id, payload.role);
  }
}

// The book sales of one teacher: what is waiting for his answer, and his decision on each.
@Controller('api/book-purchases')
export class BookPurchasesController {
  constructor(private readonly purchases: BookPurchaseService) {}

  // the sales waiting for his answer (or, with ?status=PAID / FAILED, the ones he already decided)
  @Get('')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  list(@Payload() payload: paylodType.PayloadType, @Query('status') status?: StatusEnum) {
    return this.purchases.listForTeacher(payload.id, status);
  }

  // accept or refuse one sale (an accepted one can be taken back, with the reason the student reads)
  @Patch(':id')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  decide(@Param('id', ParseIntPipe) id: number, @Body() body: UpdatePurchaseStatusDto, @Payload() payload: paylodType.PayloadType) {
    return this.purchases.decide(id, body.status, payload.id, payload.id, body.reason);
  }
}
