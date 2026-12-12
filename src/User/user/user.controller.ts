import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { UserService } from './user.service';
import { RegisterDto } from './Dtos/register.dto';
import { ResendCodeDto, VerifyEmailDto } from './Dtos/verify-email.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './Dtos/password-reset.dto';
import { GoogleLoginDto } from './Dtos/google-login.dto';
import { FacebookLoginDto } from './Dtos/facebook-login.dto';
import { LoginDto } from './Dtos/login.dto';
import { AuthGuard } from '../../common/Guards/auth.guard';
import { Payload } from '../../common/Decorators/payload.decorator';
import { UpdateContactDto } from './Dtos/contact.dto';
import { Roles } from '../../common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { Roleguard } from '../../common/Guards/role.guard';
import { UpdateUserDto } from './Dtos/update.dto';
import { DeleteAccountDto } from './Dtos/delete-account.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_AVATAR_BYTES } from 'src/utils/upload-validation';
import * as paylodType from 'src/utils/types/paylod.type';

@Controller('api/user/')
export class UserController {
    constructor(private userService:UserService){
    }

    // Register new user
    @Post('auth/register')
    register(@Body() body:RegisterDto){
   return  this.userService.register(body);
    }

    @Post('auth/verify-email')
    @HttpCode(HttpStatus.OK)
    verifyEmail(@Body() body:VerifyEmailDto){
     return this.userService.verifyEmail(body.email as string,body.code as string);
    }

    @Post('auth/resend-code')
    @HttpCode(HttpStatus.OK)
    resendCode(@Body() body:ResendCodeDto){
     return this.userService.resendCode(body.email as string);
    }

    // Forgot password: always the same 200 answer; the link goes to the email
    @Post('auth/forgot-password')
    @HttpCode(HttpStatus.OK)
    forgotPassword(@Body() body:ForgotPasswordDto){
     return this.userService.forgotPassword(body.email as string);
    }

    @Post('auth/reset-password')
    @HttpCode(HttpStatus.OK)
    resetPassword(@Body() body:ResetPasswordDto){
     return this.userService.resetPassword(body.token as string,body.password as string);
    }

    // Login 

    @Post('auth/login')
    @HttpCode(HttpStatus.OK)
    login(@Body() body:LoginDto){
     return this.userService.login(body);
    }

    @Post('auth/google')
    @HttpCode(HttpStatus.OK)
    googleLogin(@Body() body:GoogleLoginDto){
     return this.userService.googleLogin(body.credential as string,body.role,body.signInOnly===true);
    }

    @Post('auth/facebook')
    @HttpCode(HttpStatus.OK)
    facebookLogin(@Body() body:FacebookLoginDto){
     return this.userService.facebookLogin(body.accessToken as string,body.role);
    }

    @Get('currentUser')
    @UseGuards(AuthGuard)
    getUser(@Payload() payload){
    const id=payload.id;
    return this.userService.getInstractorInfo(id);
    }
    
  
    @Roles(UserRoles.ADMIN)
    @UseGuards(AuthGuard,Roleguard)
    @Get('all_users')
    getAll(@Query('page') page?: string, @Query('limit') limit?: string){
        return this.userService.getAllUsers(page, limit);
    }

    // The student saves his own phone and his guardian's WhatsApp number (contact data, not a login).
    @Patch('contact')
    @UseGuards(AuthGuard)
    updateContact(@Payload() payload:paylodType.PayloadType,@Body() body:UpdateContactDto){
     return this.userService.updateContact(payload.id,body)
    }

    // Update User By Himself
    @Patch('update')
    @UseGuards(AuthGuard)
    updeteUserByUser(@Payload() payload:paylodType.PayloadType,@Body() body:UpdateUserDto){
     return this.userService.updateUser(payload.id,body,true)
    }

      // Update User By Admin
    @Patch('updateByAdmin/:id')
    @Roles(UserRoles.ADMIN)
    @UseGuards(AuthGuard,Roleguard)
    updeteUserByAdmin(@Param('id',new ParseIntPipe) id,@Body() body:UpdateUserDto){
    return this.userService.updateUser(id,body)
    }

    // Delete User By User 
      @Delete('delete')
    @UseGuards(AuthGuard)
    deleteUserByUser(@Payload() payload:paylodType.PayloadType,@Body() body:DeleteAccountDto){
     return this.userService.deleteOwnAccount(payload.id,body.password,body.googleCredential)
    }

    // Change own profile photo (multipart field "avatar", image up to 2 MB)
    @Patch('avatar')
    @UseGuards(AuthGuard)
    @UseInterceptors(FileInterceptor('avatar',{limits:{fileSize:MAX_AVATAR_BYTES}}))
    updateAvatar(@Payload() payload:paylodType.PayloadType,@UploadedFile() file:Express.Multer.File){
     return this.userService.updateAvatar(payload.id,file)
    }


    
    // Delete User By Admin 
      @Delete('deleteByAdmin/:id')
      @Roles(UserRoles.ADMIN)
    @UseGuards(AuthGuard,Roleguard)
    deleteUserByAdmin(@Param('id',new ParseIntPipe) id ){
     return this.userService.deleteUser(id);
    }

    @Get('role')
    @UseGuards(AuthGuard)
    getRole(@Payload() payload:paylodType.PayloadType){
      return payload.role;
    }
    


}
