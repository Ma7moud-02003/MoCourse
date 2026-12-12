import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QuestionEntity } from './question.entity';
import { Repository } from 'typeorm';
import { CreateQuestionsDto } from './dtos/question.dto';
import { QuizService } from 'src/quiz/quiz.service';
import { UpdateQuestionDto } from './dtos/updateQuestion.dto';
import { ChoiceEntity } from 'src/choice/choise.entity';
import { QuizEntity } from 'src/quiz/quiz.entity';
import { syncTotalMarks } from 'src/quiz/total-marks';
import { validateChoices } from './question-rules';
import { QuizAttemptEntity } from 'src/quiz-attempt/quiz-attemp.entity';
import { Optional } from '@nestjs/common';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { verifyQuestionImage } from './question-image';
import { copyExamQuestionsIntoBank } from 'src/question-bank/bank-copy';

const EXAM_STARTED = 'Students already started this exam, so its questions, choices and marks can no longer change';

// call inside the transaction, right after the exam row is locked
async function assertNoAttempts(manager: any, quizId: number) {
    const attempts = await manager.count(QuizAttemptEntity, { where: { quiz: { id: quizId } } });
    if (attempts > 0) throw new ConflictException(EXAM_STARTED);
}


@Injectable()
export class QuestionService {
    constructor(
        @InjectRepository(QuestionEntity)
        private repo:Repository<QuestionEntity>,
        @InjectRepository(ChoiceEntity)
        private choiceRepo:Repository<ChoiceEntity>,
        private quizService:QuizService,
        @Optional() private cloudinary?: CloudinaryService,


    ){}

public async addQuestins(insId:number,dto:CreateQuestionsDto){
if(!insId||!dto.quizId||!dto.questions.length) throw new BadRequestException();
const insVerifyed=await this.quizService.verifyingInstractors(dto.quizId,insId);
if(!insVerifyed) throw new ForbiddenException();
dto.questions.forEach(q=>validateChoices(q.type,q.choices));
// verify every picture at Cloudinary before anything is saved
const images=await Promise.all(dto.questions.map(q=>(q.imageUrl||q.imagePublicId)?verifyQuestionImage(this.cloudinary,q.imageUrl,q.imagePublicId):Promise.resolve(null)));
const questions=dto.questions.map((questionDto,i)=>{
    const question=this.repo.create({
        question:questionDto.question,
        type:questionDto.type,
        mark:questionDto.mark,
        order:questionDto.order,
        imageUrl:images[i]?.imageUrl??null,
        imagePublicId:images[i]?.imagePublicId??null,
        quiz:{id:dto.quizId},
        choices:questionDto.choices.map(choise=>({
            text:choise.text,
            order:choise.order,
            isCorrect:choise.isCorrect
        }))

    })
    return question;
})
// lock the quiz row, save the questions and refresh totalMarks in one step
return this.repo.manager.transaction(async (manager) => {
    // the lock is taken on the quiz row alone: Postgres refuses FOR UPDATE on the nullable side of
    // an outer join, and section/lesson are optional relations, so they are loaded after the lock
    const locked = await manager.findOne(QuizEntity, {
        where: { id: dto.quizId },
        lock: { mode: 'pessimistic_write' },
    });
    if (!locked) throw new NotFoundException('Quiz not found');
    const quiz = await manager.findOne(QuizEntity, {
        where: { id: dto.quizId },
        relations: { course: true, section: true, lesson: true },
    });
    if (!quiz) throw new NotFoundException('Quiz not found');
    await assertNoAttempts(manager, dto.quizId);
    const saved = await manager.save(questions);
    await syncTotalMarks(manager, dto.quizId);
    // every question written inside an exam also lands in the teacher's bank, so the exams he
    // already writes build the bank by themselves (a copy: the exam keeps its own rows)
    await copyExamQuestionsIntoBank(
        manager,
        {
            teacherId: insId,
            grade: quiz.course?.level ?? null,
            courseId: quiz.course?.id ?? null,
            sectionId: quiz.section?.id ?? null,
            lessonId: quiz.lesson?.id ?? null,
        },
        quiz.id,
        saved as any,
        dto.questions.map((question) => question.difficulty),
    );
    return saved;
});
}

public async updateQuestion(insId: number, questionId: number, dto: UpdateQuestionDto) {
  if (!insId || !questionId) {
    throw new BadRequestException('Instructor ID and Question ID are required');
  }

  const existingQuestion = await this.repo.findOne({
    where: { id: questionId },
    relations: ['quiz', 'choices'],
  });

  if (!existingQuestion) {
    throw new NotFoundException('Question not found');
  }

  const insVerified = await this.quizService.verifyingInstractors(
    existingQuestion.quiz.id,
    insId,
  );
  if (!insVerified) {
    throw new ForbiddenException('You do not have permission to update this question');
  }

  return this.repo.manager.transaction(async (manager) => {
    // lock the exam row first, then refuse if any student already started
    await manager.findOne(QuizEntity, {
      where: { id: existingQuestion.quiz.id },
      lock: { mode: 'pessimistic_write' },
    });
    await assertNoAttempts(manager, existingQuestion.quiz.id);
    const markBefore = existingQuestion.mark;
    // picture: both fields set = replace, both null = remove, neither = leave as it is
    let oldImageToDelete: string | null = null;
    if (dto.imageUrl === null || dto.imagePublicId === null) {
      if (dto.imageUrl || dto.imagePublicId) throw new BadRequestException('Send both imageUrl and imagePublicId, or null for both to remove the picture');
      oldImageToDelete = existingQuestion.imagePublicId;
      existingQuestion.imageUrl = null;
      existingQuestion.imagePublicId = null;
    } else if (dto.imageUrl !== undefined || dto.imagePublicId !== undefined) {
      const next = await verifyQuestionImage(this.cloudinary, dto.imageUrl, dto.imagePublicId);
      if (existingQuestion.imagePublicId && existingQuestion.imagePublicId !== next.imagePublicId) oldImageToDelete = existingQuestion.imagePublicId;
      existingQuestion.imageUrl = next.imageUrl;
      existingQuestion.imagePublicId = next.imagePublicId;
    }
    existingQuestion.question = dto.question ?? existingQuestion.question;
    existingQuestion.type = dto.type ?? existingQuestion.type;
    existingQuestion.mark = dto.mark ?? existingQuestion.mark;
    existingQuestion.order = dto.order ?? existingQuestion.order;

    if (dto.choices) {
      const existingById = new Map(existingQuestion.choices.map((c) => [c.id, c]));

      // أي id مبعوت لازم يكون تبع نفس السؤال
      for (const incoming of dto.choices) {
        if (incoming.id !== undefined && !existingById.has(incoming.id)) {
          throw new BadRequestException(
            `Choice ${incoming.id} does not belong to this question`,
          );
        }
      }

      // حدّث الموجود في مكانه، وأنشئ الجديد
      const finalChoices = dto.choices.map((incoming) => {
        const current =
          incoming.id !== undefined ? existingById.get(incoming.id) : undefined;

        if (current) {
          current.text = incoming.text ?? current.text;
          current.order = incoming.order ?? current.order;
          current.isCorrect = incoming.isCorrect ?? current.isCorrect;
          return current;
        }

        return manager.create(ChoiceEntity, {
          text: incoming.text,
          order: incoming.order,
          isCorrect: incoming.isCorrect,
        });
      });

      // check the final state before anything is removed or saved
      validateChoices(existingQuestion.type, finalChoices);

      // امسح بس الاختيارات اللي اتشالت
      const keptIds = new Set(
        dto.choices.filter((c) => c.id !== undefined).map((c) => c.id),
      );
      const removed = existingQuestion.choices.filter((c) => !keptIds.has(c.id));
      if (removed.length > 0) {
        await manager.remove(removed);
      }
      existingQuestion.choices = finalChoices;
    } else {
      // no new choices sent: the current choices must still fit the rules (any edit)
      validateChoices(existingQuestion.type, existingQuestion.choices);
    }

    const saved = await manager.save(existingQuestion);
    if (existingQuestion.mark !== markBefore) {
      await syncTotalMarks(manager, existingQuestion.quiz.id);
    }
    // the old picture goes only after the new state is saved; a provider problem never fails the request
    if (oldImageToDelete) await this.cloudinary?.destroyAsset(oldImageToDelete);
    return saved;
  });
}

async  deleteQuestions(questionId:number,insId:number){
if(!questionId||!insId) throw new BadRequestException();
const question=await this.repo.findOne({
    where:{id:questionId},relations:{quiz:true},select:{id:true,imagePublicId:true,quiz:{id:true,isPublished:true}}
})
if(!question) throw new NotFoundException();


  const verified = await this.quizService.verifyingInstractors(
    question.quiz.id,
    insId,
  );

  if (!verified) {
    throw new ForbiddenException();
  }
  // lock the quiz row so deletes and publish/unpublish on this exam run one at a time
  return this.repo.manager.transaction(async (manager) => {
    const quiz = await manager.findOne(QuizEntity, {
      where: { id: question.quiz.id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!quiz) throw new NotFoundException();
    await assertNoAttempts(manager, quiz.id);
    if (quiz.isPublished) {
      const questionsCount = await manager.count(QuestionEntity, { where: { quiz: { id: quiz.id } } });
      if (questionsCount <= 1) {
        throw new BadRequestException('Unpublish the exam before deleting its last question');
      }
    }
    const imageId = question.imagePublicId ?? null;
    const removed = await manager.remove(question);
    await syncTotalMarks(manager, quiz.id);
    // no orphan left at Cloudinary: the picture goes with its question (best effort, never throws)
    if (imageId) await this.cloudinary?.destroyAsset(imageId);
    return removed;
  });
}









async getQuizQuestions(quizId:number,insId:number){
if(!quizId||!insId) throw new BadRequestException();
const insVerifyed=await this.quizService.verifyingInstractors(quizId,insId);
if(!insVerifyed) throw new ForbiddenException();
const questions=await this.repo.find({
    where:{quiz:{id:quizId}},relations:{choices:true}
})
return questions;
}


}
