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
import { CreateTeacherDto } from './Dtos/create-teacher.dto';
import { randomPassword } from './random-password';
import { SETUP_TTL_MS } from './setup-link';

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
      if(!user.email) return;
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
    /**
     * Forgot password: the phone number or the email. A student who gave an email gets the link there.
     * A student who gave none cannot be reached by email, so the answer stays the same and the page tells
     * him to ask the admin for a new password. The answer never says whether an account exists.
     */
    public async forgotPassword(identifierRaw:string){
      const result={message:'If this account has an email, a reset link was sent to it'};
      if(!this.mail?.isConfigured()) throw new ServiceUnavailableException('Could not send the email, try again later');
      const user=await this.findByIdentifier(identifierRaw);
      if(!user||user.suspended||!user.email) return result;
      if(user.passwordResetSentAt&&Date.now()-user.passwordResetSentAt.getTime()<RESET_COOLDOWN_MS) return result;
      const token=newResetToken();
      user.passwordResetHash=hashResetToken(token);
      user.passwordResetExpiresAt=new Date(Date.now()+RESET_TTL_MS);
      user.passwordResetSentAt=new Date();
      await this.userRepo.save(user);
      const {subject,text}=resetEmail(`${frontendBaseUrl()}/reset-password?token=${token}`);
      try{ await this.mail.send(String(user.email),subject,text); }
      catch{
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

    // Sign in with Google. The Client ID comes from GOOGLE_CLIENT_ID; without it the feature is off (503).
    // Google never opens an account here: the email has to belong to an account that already exists (students
    // sign up with phone + password, teacher accounts are opened by the admin). An unknown email gets
    // GOOGLE_NO_ACCOUNT carrying the email, and the login page sends him to sign-up with it filled in.
    public async googleLogin(credential:string){
      const clientId=process.env.GOOGLE_CLIENT_ID;
      if(!clientId) throw new ServiceUnavailableException('Google sign-in is not set up');
      const profile=await verifyGoogleToken(credential,clientId);
      const user=await this.userRepo.findOne({where:{email:ILike(profile.email.replace(/[\\%_]/g,'\\$&'))}});
      if(!user) throw new NotFoundException({statusCode:404,message:'No account with this email',code:'GOOGLE_NO_ACCOUNT',email:profile.email});
      return this.signInConfirmedUser(user);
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

    // The email was confirmed by Facebook: log in the account with it, or create it. Google no longer comes
    // through here: googleLogin only signs in an account that already exists.
    private async loginWithConfirmedEmail(email:string,name:string,roleRaw?:string){
      let user=await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))}});
      // a Facebook account can never become admin; new accounts are student unless an instructor was asked for
      const role=roleRaw===UserRoles.INSTRACTOR ? UserRoles.INSTRACTOR : UserRoles.STUDENT;
      if(!user){
        user=await this.userRepo.save(this.userRepo.create({
          fullName:name,
          email,
          password:await this.unusablePassword(),
          role,
          avatar:this.getAvatar(role),
          isVerified:true,
        }));
      }
      return this.signInConfirmedUser(user);
    }

    // Signs in an account whose email Google or Facebook has just proved belongs to the person asking.
    private async signInConfirmedUser(user:UserEntity){
      if(!user.isVerified){
        // The provider proved the owner of this email. A password set by someone who never confirmed it is thrown away.
        user.isVerified=true;
        user.password=await this.unusablePassword();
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

    // nobody can log in with a password they do not know: provider-created accounts get a random unusable one
    private unusablePassword(){ return bcrypt.hash(randomBytes(32).toString('hex'),10); }

    /**
     * Public student sign-up: the four-part name, the student's own phone, his guardian's phone and a
     * password. The phone is the login, so no code is emailed and nobody waits: the account is created
     * and signed in right away. Public sign-up can never make a teacher or an admin; a teacher account is
     * opened by the admin (createTeacherAccount).
     */
    public async register(dto: RegisterDto) {
      // the four names are typed in four fields and stored as the one full name
      const fullName = [dto.firstName, dto.secondName, dto.thirdName, dto.fourthName]
        .map((part) => String(part ?? '').trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ');
      const phone = normalizePhone(dto.phone);
      const guardianPhone = normalizePhone(dto.guardianPhone);
      const email = dto.email?.trim() || null;
      if (!fullName || fullName.split(' ').length < 4) throw new BadRequestException('اكتب الاسم الرباعي كامل: الاسم الأول والتاني والتالت والرابع');
      if (!phone) throw new BadRequestException('اكتب رقم موبايل صح، مثلاً 01012345678');
      if (!guardianPhone) throw new BadRequestException('اكتب رقم موبايل ولي الأمر، مثلاً 01012345678');
      if (!dto.password || dto.password.length < 6) throw new BadRequestException('كلمة السر لازم تكون 6 حروف أو أكتر');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('اكتب إيميل صح، أو سيبه فاضي');
      if (await this.userRepo.findOne({ where: { phone }, select: { id: true } })) {
        throw new ConflictException('الرقم ده مسجل قبل كده، سجل دخول بنفس الرقم أو استخدم رقم تاني');
      }
      if (email && await this.userRepo.findOne({ where: { email: ILike(email.replace(/[\\%_]/g, '\\$&')) }, select: { id: true } })) {
        throw new ConflictException('الإيميل ده مسجل قبل كده، سجل دخول أو استخدم إيميل تاني');
      }
      const role = UserRoles.STUDENT;
      let newUser: UserEntity;
      try {
        newUser = await this.userRepo.save(this.userRepo.create({
          fullName, email, phone, guardianWhatsapp: guardianPhone,
          password: await bcrypt.hash(dto.password, 10),
          role, avatar: this.getAvatar(role), isVerified: true,
        }));
      } catch (e: any) {
        if (e?.code === '23505' || e?.driverError?.code === '23505') {
          throw new ConflictException('الرقم ده مسجل قبل كده، سجل دخول بنفس الرقم أو استخدم رقم تاني');
        }
        throw e;
      }
      await this.claimCourseInvites(newUser);
      const token = await this.generateToken({ id: newUser.id, role: newUser.role });
      return { message: 'Account Registered Successfully', token };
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
  const identifier = String(dto.identifier ?? dto.email ?? '').trim();
  const password = dto.password;
  const user = await this.findByIdentifier(identifier);
  if (!user) {
    if (password) await bcrypt.compare(password, DUMMY_HASH);
    throw new BadRequestException('الرقم أو كلمة السر غلط');
  }
  const isPasswordTrue = password ? await bcrypt.compare(password, user.password) : false;
  if (!isPasswordTrue) throw new BadRequestException('الرقم أو كلمة السر غلط');
  if (user.suspended) throw new ForbiddenException({ statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' });
  // only an account made before the phone sign-up can still be waiting for an email code
  if (!user.isVerified && this.verificationOn()) {
    throw new ForbiddenException({ statusCode: 403, message: 'Email not confirmed', code: 'EMAIL_NOT_VERIFIED' });
  }
  const token = await this.generateToken({ id: user.id, role: user.role });
  return {
    message: 'Account logged Successfully',
    token: token
  };
}

/** The account a login belongs to: a phone number in any shape, or an email for an older account. */
private findByIdentifier(identifierRaw: string) {
  const raw = String(identifierRaw ?? '').trim();
  if (!raw) return Promise.resolve(null);
  if (raw.includes('@')) {
    return this.userRepo.findOne({ where: { email: ILike(raw.replace(/[\\%_]/g, '\\$&')) } });
  }
  const phone = normalizePhone(raw);
  if (!phone) return Promise.resolve(null);
  return this.userRepo.findOne({ where: { phone } });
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






    /**
     * An admin opens a teacher account. No password is chosen here: the teacher gets a one-use link
     * (good for a week) that lets him set his own, the same token the "forgot password" mail uses.
     */
    public async createTeacherAccount(dto:CreateTeacherDto){
      const fullName=String(dto.fullName??'').trim().replace(/\s+/g,' ');
      const phone=normalizePhone(dto.phone);
      const email=dto.email?.trim()||null;
      if(!fullName||fullName.split(' ').length<2) throw new BadRequestException('اكتب اسم المدرّس كامل');
      if(!phone) throw new BadRequestException('اكتب رقم موبايل صح، مثلاً 01012345678');
      if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('اكتب إيميل صح، أو سيبه فاضي');
      if(await this.userRepo.findOne({where:{phone},select:{id:true}})) throw new ConflictException('الرقم ده مسجل قبل كده لحساب تاني');
      if(email&&await this.userRepo.findOne({where:{email:ILike(email.replace(/[\\%_]/g,'\\$&'))},select:{id:true}})) throw new ConflictException('الإيميل ده مسجل قبل كده لحساب تاني');
      const user=await this.userRepo.save(this.userRepo.create({
        fullName,email,phone,
        password:await bcrypt.hash(randomBytes(32).toString('hex'),10),
        role:UserRoles.INSTRACTOR,avatar:this.getAvatar(UserRoles.INSTRACTOR),isVerified:true,
      }));
      const link=await this.issueSetupLink(user);
      return {id:user.id,fullName,phone,email,...link};
    }

    /** A fresh one-use link for a teacher who never set a password, or whose link expired. */
    public async teacherSetupLink(id:number){
      const user=await this.userRepo.findOne({where:{id}});
      if(!user) throw new NotFoundException('User Not Found');
      if(user.role!==UserRoles.INSTRACTOR) throw new BadRequestException('This account is not a teacher');
      const link=await this.issueSetupLink(user);
      return {id:user.id,fullName:user.fullName,phone:user.phone,email:user.email,...link};
    }

    /** Stores a one-use setup token (only its hash) and returns the link the admin hands over. */
    private async issueSetupLink(user:UserEntity){
      const token=newResetToken();
      const expiresAt=new Date(Date.now()+SETUP_TTL_MS);
      user.passwordResetHash=hashResetToken(token);
      user.passwordResetExpiresAt=expiresAt;
      user.passwordResetSentAt=new Date();
      await this.userRepo.save(user);
      return {setupUrl:`${frontendBaseUrl()}/reset-password?token=${token}`,setupExpiresAt:expiresAt};
    }

    /**
     * The admin gives a student a new password (a student who gave no email cannot reset one himself).
     * The password is returned once, for the admin to hand over; only its hash is stored.
     */
    public async resetPasswordByAdmin(id:number){
      const user=await this.userRepo.findOne({where:{id}});
      if(!user) throw new NotFoundException('User Not Found');
      const password=randomPassword();
      user.password=await bcrypt.hash(password,10);
      user.passwordResetHash=null;
      user.passwordResetExpiresAt=null;
      user.passwordResetSentAt=null;
      user.isVerified=true;
      await this.userRepo.save(user);
      return {message:'Password reset',password};
    }

}
