import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { UserEntity } from '../user.entity';
import { ILike, Repository } from 'typeorm';
import { RegisterDto } from './Dtos/register.dto';
import * as bcrypt from 'bcryptjs';
import { LoginDto } from './Dtos/login.dto';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { DEFAULT_AVATARS,  } from 'src/utils/constants';
import { JwtService } from '@nestjs/jwt';
import { PayloadType } from 'src/utils/types/paylod.type';
import { QuizAttemptEntity } from 'src/quiz-attempt/quiz-attemp.entity';
import { UpdateUserDto } from './Dtos/update.dto';
import { pageResult, parsePaging } from 'src/utils/pagination';
import { CourseEntity } from 'src/course/course.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { BookPurchaseEntity } from 'src/books/book-purchase.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { publicIdFromUrl } from 'src/common/cloudinary/cloudinary-public-id';
import { assertImageFile, MAX_AVATAR_BYTES } from 'src/utils/upload-validation';
import { MailService } from 'src/common/mail.service';
import { CODE_TTL_MS, MAX_CODE_ATTEMPTS, RESEND_COOLDOWN_MS, codeEmail, codeMatches, hashCode, newCode } from './email-code';
import { verifyGoogleToken } from './google-token';
import { verifyFacebookToken } from './facebook-token';
import { randomBytes } from 'crypto';
import { RESET_COOLDOWN_MS, RESET_TTL_MS, frontendBaseUrl, hashResetToken, isResetTokenShape, newResetToken, resetEmail, resetTokenMatches } from './password-reset';
import { PaymentinfoService } from 'src/instructor-payment-info/paymentinfo/paymentinfo.service';
import { CourseInviteService } from 'src/course-invite/course-invite.service';
import { UpdateContactDto } from './Dtos/contact.dto';
import { isPhoneText, normalizePhone } from './contact';

// hash of a random string, used only to keep login timing the same for unknown emails
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-' + Math.random(), 10);

@Injectable()
export class UserService {
    constructor(
    @InjectRepository(UserEntity)
    private userRepo:Repository<UserEntity>,
    private jwtService:JwtService,
    private payment:PaymentinfoService,
    private cloudinary:CloudinaryService,
    private mail?:MailService,
    // free course invites waiting for this email open their course the moment the account is confirmed
    private invites?:CourseInviteService
    ){
    }

    // email codes are used only when the SMTP_* settings exist and EMAIL_VERIFICATION is not "off"
    private verificationOn():boolean{
      return !!this.mail?.isConfigured() && process.env.EMAIL_VERIFICATION !== 'off';
    }

    // A confirmed email can be the address a teacher added to a course for free. Claiming runs after the
    // account is saved and never blocks the sign-up: a broken invite must not cost him his account.
    private async claimCourseInvites(user:UserEntity){
      try{ await this.invites?.claimForUser({id:user.id,email:user.email}); }catch(error){ console.error('course invite claim failed',error); }
    }

    // stores a fresh code on the user and emails it; throws if the email cannot be sent
    private async issueCode(user:UserEntity){
      const code=newCode();
      user.emailCodeHash=hashCode(code);
      user.emailCodeExpiresAt=new Date(Date.now()+CODE_TTL_MS);
      user.emailCodeAttempts=0;
      user.emailCodeSentAt=new Date();
      await this.userRepo.save(user);
      const {subject,text}=codeEmail(code);
      await this.mail!.send(String(user.email),subject,text);
    }

    public async verifyEmail(emailRaw:string,code:string){
      const email=String(emailRaw).trim();
      const user=await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))}});
      const bad=new BadRequestException('Invalid or expired code');
      if(!user||user.isVerified||!user.emailCodeHash||!user.emailCodeExpiresAt) throw bad;
      if(user.emailCodeExpiresAt.getTime()<Date.now()||user.emailCodeAttempts>=MAX_CODE_ATTEMPTS) throw bad;
      if(!codeMatches(code,user.emailCodeHash)){
        user.emailCodeAttempts+=1;
        await this.userRepo.save(user);
        throw bad;
      }
      user.isVerified=true;
      user.emailCodeHash=null;
      user.emailCodeExpiresAt=null;
      user.emailCodeAttempts=0;
      await this.userRepo.save(user);
      await this.claimCourseInvites(user);
      const token=await this.generateToken({id:user.id,role:user.role});
      return {message:'Email verified',token};
    }

    // same answer whether or not the email exists, so it cannot be used to list accounts
    public async resendCode(emailRaw:string){
      const result={message:'If the account is waiting for confirmation, a new code was sent'};
      if(!this.verificationOn()) return result;
      const email=String(emailRaw).trim();
      const user=await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))}});
      if(!user||user.isVerified) return result;
      if(user.emailCodeSentAt&&Date.now()-user.emailCodeSentAt.getTime()<RESEND_COOLDOWN_MS){
        throw new HttpException('Wait a minute before asking for another code',HttpStatus.TOO_MANY_REQUESTS);
      }
      try{ await this.issueCode(user); }catch{ throw new ServiceUnavailableException('Could not send the email, try again later'); }
      return result;
    }

    /**
     * Forgot password. The answer is the same whether or not the email has an account, so it cannot be used to list
     * accounts. A link with a one-time token goes to the email (valid one hour, works once). Accounts that signed in
     * with Google have no usable password; the same link lets them set one.
     */
    public async forgotPassword(emailRaw:string){
      const result={message:'If this email has an account, a reset link was sent to it'};
      if(!this.mail?.isConfigured()) throw new ServiceUnavailableException('Could not send the email, try again later');
      const email=String(emailRaw).trim();
      const user=await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))}});
      if(!user||user.suspended) return result;
      if(user.passwordResetSentAt&&Date.now()-user.passwordResetSentAt.getTime()<RESET_COOLDOWN_MS) return result;
      const token=newResetToken();
      user.passwordResetHash=hashResetToken(token);
      user.passwordResetExpiresAt=new Date(Date.now()+RESET_TTL_MS);
      user.passwordResetSentAt=new Date();
      await this.userRepo.save(user);
      const {subject,text}=resetEmail(`${frontendBaseUrl()}/reset-password?token=${token}`);
      try{ await this.mail.send(String(user.email),subject,text); }
      catch{
        // nothing reached the inbox, so the stored token is useless: clear it and let him ask again at once
        user.passwordResetHash=null;user.passwordResetExpiresAt=null;user.passwordResetSentAt=null;
        await this.userRepo.save(user);
        throw new ServiceUnavailableException('Could not send the email, try again later');
      }
      return result;
    }

    /**
     * Set a new password with the token from the email. A wrong, used or expired token gets the same 400.
     * The token is cleared on success, so the link works once. Opening it proves the email, so the account counts as confirmed.
     */
    public async resetPassword(token:string,password:string){
      const bad=new BadRequestException('Invalid or expired link');
      if(!isResetTokenShape(token)||!password) throw bad;
      const user=await this.userRepo.findOne({where:{passwordResetHash:hashResetToken(token)}});
      if(!user||!user.passwordResetHash||!user.passwordResetExpiresAt) throw bad;
      if(user.passwordResetExpiresAt.getTime()<Date.now()||!resetTokenMatches(token,user.passwordResetHash)) throw bad;
      user.password=await bcrypt.hash(password,10);
      user.passwordResetHash=null;
      user.passwordResetExpiresAt=null;
      user.passwordResetSentAt=null;
      user.isVerified=true;
      user.emailCodeHash=null;
      user.emailCodeExpiresAt=null;
      user.emailCodeAttempts=0;
      await this.userRepo.save(user);
      return {message:'Password changed'};
    }

    // Sign in / sign up with Google. The Client ID comes from GOOGLE_CLIENT_ID; without it the feature is off (503).
    public async googleLogin(credential:string,roleRaw?:string,signInOnly?:boolean){
      const clientId=process.env.GOOGLE_CLIENT_ID;
      if(!clientId) throw new ServiceUnavailableException('Google sign-in is not set up');
      const profile=await verifyGoogleToken(credential,clientId);
      // From the login page a Google account with no account here is not created: the answer carries the
      // email, and the page sends him to sign-up with it filled in (no silent student account).
      if(signInOnly){
        const known=await this.userRepo.findOne({where:{email:ILike(profile.email.replace(/[\\%_]/g,'\\$&'))},select:{id:true,email:true}});
        if(!known) throw new NotFoundException({statusCode:404,message:'No account with this email',code:'GOOGLE_NO_ACCOUNT',email:profile.email});
      }
      return this.loginWithConfirmedEmail(profile.email,profile.name,roleRaw);
    }

    // Sign in / sign up with Facebook. Needs FACEBOOK_APP_ID and FACEBOOK_APP_SECRET; without them the feature is off (503).
    // If Facebook does not share an email, nothing is created: the answer is a 422 with the name, and the
    // frontend finishes with the normal sign-up form (email + password + confirmation code).
    public async facebookLogin(accessToken:string,roleRaw?:string){
      const appId=process.env.FACEBOOK_APP_ID;
      const appSecret=process.env.FACEBOOK_APP_SECRET;
      if(!appId||!appSecret) throw new ServiceUnavailableException('Facebook sign-in is not set up');
      const profile=await verifyFacebookToken(accessToken,appId,appSecret);
      if(!profile.email) throw new UnprocessableEntityException({message:'Facebook did not share an email',code:'FACEBOOK_EMAIL_REQUIRED',name:profile.name});
      return this.loginWithConfirmedEmail(profile.email,profile.name,roleRaw);
    }

    // The email was confirmed by Google / Facebook: log in the account with it, or create it.
    private async loginWithConfirmedEmail(email:string,name:string,roleRaw?:string){
      let user=await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))}});
      // a Google account can never become admin; new accounts are student unless an instructor was asked for
      const role=roleRaw===UserRoles.INSTRACTOR ? UserRoles.INSTRACTOR : UserRoles.STUDENT;
      // nobody can log in with a password they do not know: Google accounts get a random unusable one
      const unusablePassword=()=>bcrypt.hash(randomBytes(32).toString('hex'),10);
      if(!user){
        user=await this.userRepo.save(this.userRepo.create({
          fullName:name,
          email,
          password:await unusablePassword(),
          role,
          avatar:this.getAvatar(role),
          isVerified:true,
        }));
      }else if(!user.isVerified){
        // Google proved the owner of this email. A password set by someone who never confirmed it is thrown away.
        user.isVerified=true;
        user.password=await unusablePassword();
        user.emailCodeHash=null;
        user.emailCodeExpiresAt=null;
        user.emailCodeAttempts=0;
        await this.userRepo.save(user);
      }
      if(user.suspended) throw new ForbiddenException({statusCode:403,message:'Account suspended',code:'ACCOUNT_SUSPENDED'});
      await this.claimCourseInvites(user);
      const token=await this.generateToken({id:user.id,role:user.role});
      return {message:'Account logged Successfully',token};
    }

    // register function imortant 
 public async register(dto: RegisterDto) {
  const { fullName, password } = dto;
  const email = dto.email?.trim();
  // public sign-up can never create an admin; only student or instructor
  const role = dto.role === UserRoles.INSTRACTOR ? UserRoles.INSTRACTOR : UserRoles.STUDENT;
  // same address in another letter case counts as the same account
  const userInDatabase = await this.userRepo.findOne({ where: { email: ILike(String(email).replace(/[\\%_]/g, '\\$&')) } });
  const verifyOn = this.verificationOn();
  // an account that never confirmed its email does not block the address: sign-up is retried and a new code is sent
  if (userInDatabase && !(verifyOn && !userInDatabase.isVerified)) {
    throw new BadRequestException('Email is already used');
  }
  if(password){
    const hashedPassword = await bcrypt.hash(password, 10);
  const avatar=this.getAvatar(role);
  if (userInDatabase) {
    userInDatabase.fullName = fullName as string;
    userInDatabase.password = hashedPassword;
    userInDatabase.role = role;
    try { await this.issueCode(userInDatabase); } catch { throw new ServiceUnavailableException('Could not send the email, try again later'); }
    return { message: 'Confirmation code sent', requiresVerification: true, email };
  }
  let newUser = this.userRepo.create({
    fullName,
    email,
    password: hashedPassword,
    role,
    avatar,
    isVerified: !verifyOn,
  });
   newUser=  await this.userRepo.save(newUser);
  if (verifyOn) {
    try {
      await this.issueCode(newUser);
    } catch {
      // no working email means no way to confirm: do not leave a stuck account behind
      await this.userRepo.delete({ id: newUser.id } as any);
      throw new ServiceUnavailableException('Could not send the email, try again later');
    }
    return { message: 'Confirmation code sent', requiresVerification: true, email };
  }
  await this.claimCourseInvites(newUser);
  const payload:PayloadType={id:newUser.id,role:newUser.role};
 const token=await this.generateToken(payload)
  return {
    message: 'Account Registered Successfully',
    token:token
  };
  }
}
/**
 * 
 * @param LoginDto 
 * @returns  Jwt-Token
 */

 getAvatar(role:string):string{
  let avatar = '';
  switch (role) {
    case UserRoles.ADMIN:
      avatar = DEFAULT_AVATARS.ADMIN;
      break;
    case UserRoles.INSTRACTOR:
      avatar = DEFAULT_AVATARS.INSTRUCTOR;
      break;
    case UserRoles.STUDENT:
      avatar =DEFAULT_AVATARS.STUDENT
      break;
  }
  return avatar;
 }

public async login(dto: LoginDto) {
  const { email, password } = dto;
  // the address is matched without case: people type "Yousef123@..." while the account is stored "yousef123@..."
  const userIfExist = await this.userRepo.findOne({ where: { email: ILike(String(email ?? '').trim().replace(/[\\%_]/g, '\\$&')) } });
  // an unknown email still pays for one bcrypt check, so response time does not reveal which emails exist
  if (!userIfExist) {
    if (password) await bcrypt.compare(password, DUMMY_HASH);
    throw new BadRequestException('Invalid Cardinality');
  }
  const isPasswordTrue = password ? await bcrypt.compare(password, userIfExist.password) : false;
  if (!isPasswordTrue) {
    throw new BadRequestException('Invalid Cardinality');
  }
  if (userIfExist.suspended) throw new ForbiddenException({ statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' });
  if (!userIfExist.isVerified && this.verificationOn()) {
    throw new ForbiddenException({ statusCode: 403, message: 'Email not confirmed', code: 'EMAIL_NOT_VERIFIED' });
  }
  const payload = { id: userIfExist.id, role: userIfExist.role };
  const token = await this.generateToken(payload);
  return {
    message: 'Account logged Successfully',
    token: token
  };
}

/**
 * 
 * @param payload 
 * @returns  token
 */
// generating token
async generateToken(payload:PayloadType){
  return await this.jwtService.signAsync(payload);
} 


public async getInstractorInfo(id:number){
const user=await this.userRepo.findOne({where:{id}});
if(!user)  throw new NotFoundException('User Not Found');
const {password ,...other}=user;
// payment info exists only for instructors who added it: students and new instructors get null, not a 404
const paymentInfo=user.role===UserRoles.INSTRACTOR ? await this.payment.findInsPaymentInfo(id) : null;
return {personalInfo:other,paymentInfo};
}

/**
 * Saves the student's own phone and his guardian's WhatsApp number. They are contact data only:
 * the email stays the login, and a number never signs anybody in.
 */
public async updateContact(id:number,dto:UpdateContactDto){
const user=await this.userRepo.findOne({where:{id},select:{id:true,phone:true,guardianWhatsapp:true}});
if(!user) throw new NotFoundException('User Not Found');
if(!isPhoneText(dto.phone)||!isPhoneText(dto.guardianWhatsapp)) throw new BadRequestException('اكتب رقم تليفون صح، مثلاً 01012345678');
const phone=dto.phone===undefined?user.phone:normalizePhone(dto.phone);
const guardianWhatsapp=dto.guardianWhatsapp===undefined?user.guardianWhatsapp:normalizePhone(dto.guardianWhatsapp);
await this.userRepo.update(id,{phone,guardianWhatsapp});
return {message:'Contact saved',phone,guardianWhatsapp};
}

// role lookup without payment info: instructor info requires a payment_info row, which students never have
public async getUserRole(id:number):Promise<UserRoles>{
const user=await this.userRepo.findOne({where:{id},select:{id:true,role:true}});
if(!user)  throw new NotFoundException('User Not Found');
return user.role;
}

/** admin list, paginated, oldest account first. The password hash is never returned. */
public async getAllUsers(page?:unknown,limit?:unknown){
  const paging=parsePaging(page,limit);
  const [users,total]=await this.userRepo.findAndCount({order:{id:'ASC'},skip:paging.skip,take:paging.limit});
  const items=users.map(({password,...other})=>other);
  return pageResult(items,total,paging.page,paging.limit);
}

/**
 * Update User 
 * @param id 
 * @param dto 
 * @returns successfull messge
 */
async updateUser(id:number,dto:UpdateUserDto,requireCurrentPassword:boolean=false){
if(!dto.fullName&&!dto.password) throw new BadRequestException('No Data To Update');
const user=await this.userRepo.findOne({where:{id}});
if(!user) throw new NotFoundException();
let {fullName,password}=dto;
if(password&&requireCurrentPassword){
  if(dto.googleCredential){
    await this.confirmWithGoogle(user,dto.googleCredential);
  }else{
    const same=dto.currentPassword?await bcrypt.compare(dto.currentPassword,user.password):false;
    if(!same) throw new BadRequestException('Current password is incorrect');
  }
}
user.fullName=fullName??user.fullName;
if(password){
  const hashed=await bcrypt.hash(password,10);
  user.password=hashed;
}
 await this.userRepo.save(user);
 return {message:'User Updeted Successfully'}
}

/**
 * A person who signed up with Google has no password, so a sensitive step (delete the account,
 * set a password) is confirmed by signing in with Google again. The Google token must be made for
 * this app, belong to the same email as this account, and be fresh (made in the last 5 minutes),
 * so an old or someone else's token does not work.
 */
private async confirmWithGoogle(user:UserEntity,credential:string){
  const clientId=process.env.GOOGLE_CLIENT_ID;
  if(!clientId) throw new ServiceUnavailableException('Google sign-in is not set up');
  const profile=await verifyGoogleToken(credential,clientId);
  const fresh=profile.issuedAt>0 && Date.now()/1000-profile.issuedAt<=300;
  if(profile.email.toLowerCase()!==String(user.email).toLowerCase()) throw new BadRequestException('This Google account is not the one used for this account');
  if(!fresh) throw new BadRequestException('Google confirmation is too old, please try again');
}

/**
 * Delete the logged-in user's own account. Needs the current password, or a fresh Google confirmation.
 * An instructor who still has courses (and so maybe students) cannot delete the account.
 */
async deleteOwnAccount(id:number,password?:string,googleCredential?:string){
if(!password&&!googleCredential) throw new BadRequestException('Password is required');
const user=await this.userRepo.findOne({where:{id}});
if(!user) throw new NotFoundException();
if(googleCredential){
  await this.confirmWithGoogle(user,googleCredential);
}else{
  const ok=await bcrypt.compare(password!,user.password);
  // 400, not 401: a wrong password must not look like an expired login to the frontend
  if(!ok) throw new BadRequestException('Password is incorrect');
}
if(user.role===UserRoles.INSTRACTOR){
  const courses=await this.userRepo.manager.count(CourseEntity,{where:{Instractor:{id}}});
  if(courses>0){
    const students=await this.userRepo.manager.count(EnrollmentEntity,{where:{course:{Instractor:{id}}}});
    throw new ConflictException(`This account still has ${courses} course(s) and ${students} enrolled student(s), so it cannot be deleted`);
  }
}
return this.deleteUser(id);
}

/**
 * Change the profile photo of the logged-in user. Only the new image's URL is stored.
 */
async updateAvatar(id:number,file:Express.Multer.File|undefined){
assertImageFile(file,'Avatar');
if(file!.size>MAX_AVATAR_BYTES) throw new BadRequestException('Avatar image is too large (max 2 MB)');
const user=await this.userRepo.findOne({where:{id}});
if(!user) throw new NotFoundException();
const previous=user.avatar;
const image=await this.cloudinary.uploadFile(file!,'user/avatars','image');
user.avatar=image.secure_url;
await this.userRepo.save(user);
// the photo it replaced belongs to nobody now, so it goes too (and never fails the update)
if(previous && previous!==user.avatar) await this.deleteStoredImage(previous);
return {message:'Avatar Updated Successfully',avatar:user.avatar};
}

/**
 * Delete one image we uploaded (an avatar) from Cloudinary, given the URL stored on the row.
 * Best effort on purpose: the account or the profile change is already saved, so a provider hiccup
 * can only leave a file behind, never turn a finished operation into an error. A URL that is not
 * one of our uploads (a dicebear default, an empty field) is skipped.
 */
private async deleteStoredImage(url?:string|null){
await this.destroyStoredAsset(publicIdFromUrl(url));
}

/** same best effort, for a row that already stores the Cloudinary public id (a transfer proof) */
private async destroyStoredAsset(publicId?:string|null){
const id=String(publicId ?? '').trim();
if(!id) return;
try{
  await this.cloudinary.destroyAsset(id,'image');
}catch(e){
  console.error('could not delete a stored image',id,e);
}
}

/**
 * delete user
 * @param id 
 * @returns  seccessfull deleted message
 */
async deleteUser(id:number){
// An account with exam attempts cannot be deleted: the attempts cascade with the user and the results
// would be lost. The user row is locked first, so an attempt being created at the same moment either
// is seen by the count or waits for this transaction (its foreign key needs the same row).
let avatarUrl:string|null=null;
// transfer proofs are the student's own screenshots: their public ids are read before the rows go,
// and the files are removed only after the account is really deleted
const proofPublicIds:string[]=[];
try{
await this.userRepo.manager.transaction(async (m)=>{
  const user=await m.findOne(UserEntity,{where:{id},lock:{mode:'pessimistic_write'}});
  if(!user) throw new NotFoundException();
  // read before the row goes: the photo has to be removed from Cloudinary after the delete succeeds
  avatarUrl=user.avatar ?? null;
  const attempts=await m.count(QuizAttemptEntity,{where:{user:{id}}});
  if(attempts>0) throw new ConflictException('This account has exam attempts, so it cannot be deleted');
  const proofs=await m.find(PurchaseEntity,{where:{user:{id}},select:{id:true,publicId:true}});
  for(const proof of proofs) if(proof.publicId) proofPublicIds.push(proof.publicId);
  // a book he asked to buy is his own screenshot too, and it gets the same treatment
  const bookProofs=await m.find(BookPurchaseEntity,{where:{user:{id}},select:{id:true,publicId:true}});
  for(const proof of bookProofs) if(proof.publicId) proofPublicIds.push(proof.publicId);
  // the payment rows stay (accounting keeps them for 5 years) but they must not point at a person who is
  // gone: the screenshot is deleted, and the row keeps only its amount and transfer number
  await m.update(PurchaseEntity,{user:{id}},{thumbnail:()=>'NULL',publicId:()=>'NULL'});
  await m.update(BookPurchaseEntity,{user:{id}},{thumbnail:()=>'NULL',publicId:()=>'NULL'});
  // a request still waiting for a teacher can never be approved now: close it instead of leaving it in his queue
  await m.update(PurchaseEntity,{user:{id},status:StatusEnum.WAITING_APPROVAL},{status:StatusEnum.FAILED,rejectionReason:'تم حذف حساب الطالب'});
  await m.update(BookPurchaseEntity,{user:{id},status:StatusEnum.WAITING_APPROVAL},{status:StatusEnum.FAILED,rejectionReason:'تم حذف حساب الطالب'});
  await m.delete(UserEntity,id);
});
}catch(e:any){
  // the database refuses to delete an account that still has enrollments or courses: say so clearly (nothing is cascaded)
  if(e?.code==='23503' || e?.driverError?.code==='23503') throw new ConflictException('This account still has enrollments or courses, so it cannot be deleted');
  throw e;
}
// the account row is gone, so its photo and its payment screenshots go too: the policy promises
// that the account's data is removed, and a leftover file would break that promise
await this.deleteStoredImage(avatarUrl);
for(const publicId of proofPublicIds) await this.destroyStoredAsset(publicId);
return {message:'User Deleted Successfully'};
}





}
