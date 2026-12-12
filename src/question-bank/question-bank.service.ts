import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, DeepPartial, ILike, In, Repository } from 'typeorm';
import { BankQuestionEntity } from './bank-question.entity';
import { BankChoiceEntity } from './bank-choice.entity';
import {
  AutoPickDto,
  CreateBankQuestionDto,
  InsertIntoExamDto,
  ListBankQuestionsDto,
  UpdateBankQuestionDto,
} from './dtos/bank-question.dto';
import { CourseEntity } from 'src/course/course.entity';
import { SectionEntity } from 'src/section/section.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { QuestionEntity } from 'src/question/question.entity';
import { QuizEntity } from 'src/quiz/quiz.entity';
import { QuizAttemptEntity } from 'src/quiz-attempt/quiz-attemp.entity';
import { QuizService } from 'src/quiz/quiz.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { verifyQuestionImage } from 'src/question/question-image';
import { validateChoices } from 'src/question/question-rules';
import { syncTotalMarks } from 'src/quiz/total-marks';
import { QuestionDifficulty, DIFFICULTY_LABELS_AR, DIFFICULTIES_IN_ORDER } from 'src/utils/enums/difficulty.enum';
import { QuestionType } from 'src/utils/enums/questionTyoe.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';
import { normalizePick, pickReport, PickCounts } from './bank-pick';
import { BankScope, examCopyOf } from './bank-copy';

const EXAM_STARTED = 'Students already started this exam, so its questions can no longer change';
const NOT_IN_BANK = 'واحد من الأسئلة اللي اخترتها مش موجود في بنك الأسئلة بتاعك';

/** What the teacher's screens get for one bank question. */
export type BankQuestionView = {
  id: number;
  question: string;
  type: QuestionType;
  difficulty: QuestionDifficulty;
  difficultyLabel: string;
  mark: number;
  grade: CourseLevel | null;
  courseId: number | null;
  sectionId: number | null;
  lessonId: number | null;
  courseTitle: string | null;
  sectionTitle: string | null;
  lessonTitle: string | null;
  imageUrl: string | null;
  choices: { id: number; text: string; isCorrect: boolean; order: number }[];
  originQuizId: number | null;
  createdAt: string;
};

/**
 * The teacher's question bank.
 *
 * He writes a question once (type, difficulty, grade, lesson) and uses it in any number of exams.
 * A question written inside an exam also lands here, so the exams he already wrote fill the bank
 * by themselves. Using a bank question in an exam always copies it.
 */
@Injectable()
export class QuestionBankService {
  constructor(
    @InjectRepository(BankQuestionEntity) private readonly bank: Repository<BankQuestionEntity>,
    @InjectRepository(CourseEntity) private readonly courses: Repository<CourseEntity>,
    @InjectRepository(SectionEntity) private readonly sections: Repository<SectionEntity>,
    @InjectRepository(LessonsEntity) private readonly lessons: Repository<LessonsEntity>,
    private readonly quizService: QuizService,
    private readonly dataSource: DataSource,
    @Optional() private readonly cloudinary?: CloudinaryService,
  ) {}

  // ---------- what the teacher sees ----------

  private view(row: BankQuestionEntity): BankQuestionView {
    return {
      id: row.id,
      question: row.question,
      type: row.type,
      difficulty: row.difficulty,
      difficultyLabel: DIFFICULTY_LABELS_AR[row.difficulty] ?? row.difficulty,
      mark: row.mark,
      grade: row.grade,
      courseId: row.courseId ?? null,
      sectionId: row.sectionId ?? null,
      lessonId: row.lessonId ?? null,
      courseTitle: row.course?.title ?? null,
      sectionTitle: row.section?.title ?? null,
      lessonTitle: row.lesson?.title ?? null,
      imageUrl: row.imageUrl ?? null,
      choices: (row.choices ?? [])
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((choice) => ({ id: choice.id, text: choice.text, isCorrect: choice.isCorrect, order: choice.order })),
      originQuizId: row.originQuizId ?? null,
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    };
  }

  // ---------- where a question belongs ----------

  /**
   * Work out the grade, course, section and lesson of a question, and check the teacher really owns
   * them. A lesson fills in its section and its course; a section fills in its course.
   */
  private async scopeFor(
    teacherId: number,
    input: { grade?: CourseLevel; courseId?: number; sectionId?: number; lessonId?: number },
  ): Promise<BankScope> {
    const scope: BankScope = {
      teacherId,
      grade: input.grade ?? null,
      courseId: null,
      sectionId: null,
      lessonId: null,
    };

    if (input.lessonId) {
      const lesson = await this.lessons.findOne({
        where: { id: input.lessonId },
        relations: { section: { course: { Instractor: true } } },
      });
      if (!lesson) throw new NotFoundException('الدرس مش موجود');
      const course = lesson.section?.course;
      if (!course) throw new NotFoundException('الدرس مش تابع لكورس');
      if (course.Instractor?.id !== teacherId) {
        throw new ForbiddenException('الدرس ده مش بتاعك');
      }
      scope.courseId = course.id;
      scope.sectionId = lesson.section?.id ?? null;
      scope.lessonId = lesson.id;
      scope.grade = scope.grade ?? course.level ?? null;
      return scope;
    }

    if (input.sectionId) {
      const section = await this.sections.findOne({
        where: { id: input.sectionId },
        relations: { course: { Instractor: true } },
      });
      if (!section) throw new NotFoundException('الوحدة مش موجودة');
      const course = section.course;
      if (course?.Instractor?.id !== teacherId) throw new ForbiddenException('الوحدة دي مش بتاعتك');
      scope.courseId = course.id;
      scope.sectionId = section.id;
      scope.grade = scope.grade ?? course.level ?? null;
      return scope;
    }

    if (input.courseId) {
      const course = await this.courses.findOne({
        where: { id: input.courseId },
        relations: { Instractor: true },
      });
      if (!course) throw new NotFoundException('الكورس مش موجود');
      if (course.Instractor?.id !== teacherId) throw new ForbiddenException('الكورس ده مش بتاعك');
      scope.courseId = course.id;
      scope.grade = scope.grade ?? course.level ?? null;
      return scope;
    }

    if (!scope.grade) throw new BadRequestException('اختار الصف أو الدرس اللي السؤال بيخصه');
    return scope;
  }

  // ---------- writing ----------

  async create(teacherId: number, dto: CreateBankQuestionDto): Promise<BankQuestionView> {
    if (!teacherId) throw new BadRequestException();
    validateChoices(dto.type, dto.choices);
    const scope = await this.scopeFor(teacherId, dto);
    const image =
      dto.imageUrl || dto.imagePublicId
        ? await verifyQuestionImage(this.cloudinary, dto.imageUrl, dto.imagePublicId)
        : null;

    const saved = await this.bank.save(
      this.bank.create({
        teacherId,
        grade: scope.grade,
        courseId: scope.courseId,
        sectionId: scope.sectionId,
        lessonId: scope.lessonId,
        type: dto.type,
        difficulty: dto.difficulty,
        question: dto.question.trim(),
        mark: dto.mark,
        imageUrl: image?.imageUrl ?? null,
        imagePublicId: image?.imagePublicId ?? null,
        choices: dto.choices.map((choice) => ({
          text: choice.text,
          isCorrect: choice.isCorrect,
          order: choice.order,
        })),
      }),
    );
    return this.view(await this.reload(saved.id));
  }

  async update(teacherId: number, id: number, dto: UpdateBankQuestionDto): Promise<BankQuestionView> {
    const row = await this.owned(teacherId, id);
    const type = dto.type ?? row.type;
    const choices = dto.choices ?? row.choices ?? [];
    if (dto.choices || dto.type) validateChoices(type, choices);

    // a new picture replaces the old one; the old file is left alone because a copy of this
    // question may still be sitting in an exam the students can see
    let imageUrl = row.imageUrl;
    let imagePublicId = row.imagePublicId;
    if (dto.imageUrl || dto.imagePublicId) {
      const image = await verifyQuestionImage(this.cloudinary, dto.imageUrl, dto.imagePublicId);
      imageUrl = image.imageUrl;
      imagePublicId = image.imagePublicId;
    }

    const movedScope = dto.lessonId || dto.sectionId || dto.courseId || dto.grade;
    const scope = movedScope ? await this.scopeFor(teacherId, dto) : null;

    await this.bank.manager.transaction(async (manager) => {
      const repo = manager.getRepository(BankQuestionEntity);
      await repo.update(id, {
        question: dto.question !== undefined ? dto.question.trim() : row.question,
        type,
        difficulty: dto.difficulty ?? row.difficulty,
        mark: dto.mark ?? row.mark,
        imageUrl,
        imagePublicId,
        ...(scope
          ? {
              grade: scope.grade,
              courseId: scope.courseId,
              sectionId: scope.sectionId,
              lessonId: scope.lessonId,
            }
          : {}),
      });
      if (dto.choices) {
        await manager.getRepository(BankChoiceEntity).delete({ questionId: id });
        await manager.getRepository(BankChoiceEntity).save(
          dto.choices.map((choice) =>
            manager.getRepository(BankChoiceEntity).create({
              questionId: id,
              text: choice.text,
              isCorrect: choice.isCorrect,
              order: choice.order,
            }),
          ),
        );
      }
    });
    return this.view(await this.reload(id));
  }

  /**
   * Delete a bank question. Any exam that already used it keeps its own copy, so nothing a student
   * sees changes. The picture is not removed from Cloudinary: a copy of it may still be in an exam.
   */
  async remove(teacherId: number, id: number): Promise<{ deleted: boolean }> {
    await this.owned(teacherId, id);
    await this.bank.delete(id);
    return { deleted: true };
  }

  private async owned(teacherId: number, id: number): Promise<BankQuestionEntity> {
    const row = await this.bank.findOne({
      where: { id },
      relations: { choices: true, course: true, section: true, lesson: true },
    });
    if (!row) throw new NotFoundException('السؤال مش موجود في بنك الأسئلة');
    if (row.teacherId !== teacherId) throw new ForbiddenException('السؤال ده مش بتاعك');
    return row;
  }

  private async reload(id: number): Promise<BankQuestionEntity> {
    const row = await this.bank.findOne({
      where: { id },
      relations: { choices: true, course: true, section: true, lesson: true },
    });
    if (!row) throw new NotFoundException('السؤال مش موجود في بنك الأسئلة');
    return row;
  }

  // ---------- reading ----------

  private whereFor(teacherId: number, query: ListBankQuestionsDto | AutoPickDto) {
    const where: any = { teacherId };
    if (query.grade) where.grade = query.grade;
    if ((query as ListBankQuestionsDto).lessonId) where.lessonId = (query as ListBankQuestionsDto).lessonId;
    if ((query as ListBankQuestionsDto).courseId) where.courseId = (query as ListBankQuestionsDto).courseId;
    if ((query as ListBankQuestionsDto).type) where.type = (query as ListBankQuestionsDto).type;
    const search = (query as ListBankQuestionsDto).search;
    if (search?.trim()) where.question = ILike(`%${search.trim()}%`);
    return where;
  }

  /**
   * The bank, newest first, narrowed by grade, lesson, course, difficulty or a word in the text.
   * `counts` says how many of each difficulty match the same filters, so the picker can show what
   * there is to take.
   */
  async list(teacherId: number, query: ListBankQuestionsDto) {
    const where = this.whereFor(teacherId, query);
    if (query.difficulty) where.difficulty = query.difficulty;
    const page = Math.max(Number(query.page ?? 1), 1);
    const limit = Math.min(Math.max(Number(query.limit ?? 20), 1), 100);

    const [rows, total] = await this.bank.findAndCount({
      where,
      relations: { choices: true, course: true, section: true, lesson: true },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    // how many of each difficulty the same filters have, whatever difficulty was asked for
    const counts: PickCounts = { easy: 0, medium: 0, hard: 0 };
    const grouped = await this.bank
      .createQueryBuilder('q')
      .select('q.difficulty', 'difficulty')
      .addSelect('COUNT(*)', 'total')
      .where(this.whereFor(teacherId, { ...query, difficulty: undefined } as ListBankQuestionsDto))
      .groupBy('q.difficulty')
      .getRawMany<{ difficulty: QuestionDifficulty; total: string }>();
    for (const row of grouped) {
      if (row.difficulty in counts) counts[row.difficulty as keyof PickCounts] = Number(row.total);
    }

    return {
      items: rows.map((row) => this.view(row)),
      total,
      page,
      limit,
      totalPages: Math.max(Math.ceil(total / limit), 1),
      counts,
      totalInBank: counts.easy + counts.medium + counts.hard,
    };
  }

  /**
   * The one-click pick: take this many easy, this many medium, this many hard at random from what
   * matches the filters. Nothing is saved here; the teacher sees what was picked, can drop one, and
   * then puts them into the exam.
   */
  async autoPick(teacherId: number, dto: AutoPickDto) {
    const asked = normalizePick(dto);
    const base = this.whereFor(teacherId, dto);
    const found: PickCounts = { easy: 0, medium: 0, hard: 0 };
    const picked: BankQuestionEntity[] = [];

    for (const difficulty of DIFFICULTIES_IN_ORDER) {
      const wanted = asked[difficulty as keyof PickCounts];
      if (!wanted) continue;
      const rows = await this.bank.find({
        where: { ...base, difficulty },
        relations: { choices: true, course: true, section: true, lesson: true },
        order: { id: 'DESC' },
      });
      // a plain shuffle in memory: the bank is small next to a page of results, and this keeps the
      // pick free of raw SQL that would have to be tested against Postgres only
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rows[i], rows[j]] = [rows[j], rows[i]];
      }
      const take = rows.slice(0, wanted);
      found[difficulty as keyof PickCounts] = take.length;
      picked.push(...take);
    }

    return {
      items: picked.map((row) => this.view(row)),
      report: pickReport(asked, found),
      counts: (await this.list(teacherId, { ...dto } as ListBankQuestionsDto)).counts,
    };
  }

  // ---------- using the bank in an exam ----------

  /**
   * Put bank questions into an exam. Each one is copied, so later edits in the bank never reach an
   * exam a student already sat. Refused once a student started, like every other question change.
   */
  async insertIntoExam(teacherId: number, dto: InsertIntoExamDto) {
    const owns = await this.quizService.verifyingInstractors(dto.quizId, teacherId);
    if (!owns) throw new ForbiddenException('الامتحان ده مش بتاعك');
    const ids = [...new Set(dto.questionIds)];

    return this.dataSource.transaction(async (manager) => {
      const quiz = await manager.findOne(QuizEntity, {
        where: { id: dto.quizId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!quiz) throw new NotFoundException('الامتحان مش موجود');
      const attempts = await manager.count(QuizAttemptEntity, { where: { quiz: { id: dto.quizId } } });
      if (attempts > 0) throw new BadRequestException(EXAM_STARTED);

      const bankRows = await manager.find(BankQuestionEntity, {
        where: { id: In(ids), teacherId },
        relations: { choices: true },
      });
      if (bankRows.length !== ids.length) throw new BadRequestException(NOT_IN_BANK);

      const highest = await manager
        .getRepository(QuestionEntity)
        .createQueryBuilder('q')
        .select('MAX(q."order")', 'max')
        .where('q."quizId" = :quizId', { quizId: dto.quizId })
        .getRawOne<{ max: number | null }>();
      let order = Number(highest?.max ?? 0);

      // the order the teacher picked them in, not the order the database returned them
      const byId = new Map(bankRows.map((row) => [row.id, row]));
      const copies: QuestionEntity[] = [];
      for (const id of ids) {
        const bank = byId.get(id);
        if (!bank) continue;
        order += 1;
        const row: DeepPartial<QuestionEntity> = {
          ...examCopyOf(bank, order),
          quiz: { id: dto.quizId },
        };
        copies.push(manager.getRepository(QuestionEntity).create(row));
      }
      const saved = await manager.save(copies);
      await syncTotalMarks(manager, dto.quizId);
      return { added: saved.length, questions: saved.map((row) => row.id) };
    });
  }
}
