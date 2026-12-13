import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, LessThanOrEqual, Repository } from 'typeorm';
import { stableShuffle, seedOf } from './stable-shuffle';
import { QuizAttemptEntity } from './quiz-attemp.entity';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';
import { QuizEntity } from 'src/quiz/quiz.entity';
import { QuestionEntity } from 'src/question/question.entity';
import { StudentAnswerEntity } from 'src/student-answer/student_answer.entity';
import { ChoiceEntity } from 'src/choice/choise.entity';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';

const RESULTS_FINALIZE_BATCH = 200;

export type AttemptResult = {
  attemptId: number;
  quizId: number;
  submitted: true;
  // the teacher can hold the result back while the exam is still open (showResultImmediately = false):
  // then the score, the total, the percentage and pass/fail are not sent to the student at all
  resultHidden: boolean;
  // when the held result becomes readable: the exam's closesAt. null when nothing is hidden
  resultOpensAt: Date | null;
  score?: number;
  totalMarks?: number;
  percentage?: number;
  passMark?: number;
  passed?: boolean;
  submittedAt: Date;
  // the review (which answers were right) stays closed until the shared exam window closes,
  // because another student may still be sitting the same exam
  reviewOpensAt: Date | null;
  reviewAvailable: boolean;
};

@Injectable()
export class QuizAttemptService {
  constructor(
    @InjectRepository(QuizAttemptEntity)
    private attemptRepo: Repository<QuizAttemptEntity>,
    @InjectRepository(QuizEntity)
    private quizRepo: Repository<QuizEntity>,
    private enrollService: EnrollmentService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Start the student's one attempt on an exam, or resume it.
   * - first call inside the teacher's window (opensAt..closesAt): creates the attempt,
   *   deadline = start + the exam's timeLimit (minutes), but never later than closesAt
   *   (a late entrant only gets the rest of the window)
   * - before opensAt, after closesAt, or an exam with no window: nothing is created
   * - later calls before the deadline: returns the same attempt, same deadline
   * - already submitted: 409 with the result
   * - deadline passed and not submitted: the saved answers are graded and the attempt
   *   is closed (auto-submit), then 409 with the result
   */
  public async startAttempt(quizId: number, studentId: number) {
    const quiz = await this.quizRepo.findOne({
      where: { id: quizId },
      relations: { course: true },
      select: { id: true, isPublished: true, course: { id: true } },
    });
    if (!quiz || !quiz.isPublished) throw new NotFoundException('Exam not found');

    const enrolled = await this.enrollService.verifyStudentQuizAccess(studentId, quizId, quiz.course.id);
    if (!enrolled) throw new ForbiddenException('You need to enroll in the course first');

    // the transaction returns a value; any 409 is thrown after it commits,
    // otherwise the auto-submit grading would be rolled back
    const outcome = await this.attemptRepo.manager.transaction(async (manager) => {
      // shared row lock: students starting together do not wait for each other,
      // but an instructor edit (exclusive lock) and a start never overlap
      // user row first (shared): an account deletion (exclusive lock on the same row) cannot overlap with a start,
      // so a start never hits a half-deleted user. Then the course row (shared), then the exam row: same order
      // as course delete, so no deadlock. Account deletion only ever takes the user row first.
      const userRow = await manager.findOne(UserEntity, { where: { id: studentId }, select: { id: true }, lock: { mode: 'pessimistic_read' } });
      if (!userRow) throw new NotFoundException('Account not found');
      const courseRow = await manager.findOne(CourseEntity, { where: { id: quiz.course.id }, select: { id: true }, lock: { mode: 'pessimistic_read' } });
      if (!courseRow) throw new NotFoundException('Exam not found');
      const locked = await manager.findOne(QuizEntity, {
        where: { id: quizId },
        lock: { mode: 'pessimistic_read' },
      });
      if (!locked || !locked.isPublished) throw new NotFoundException('Exam not found');

      const existing = await manager.findOne(QuizAttemptEntity, {
        where: { quiz: { id: quizId }, user: { id: studentId } },
      });
      const now = new Date();

      if (existing) {
        if (!existing.submitted && existing.expiresAt.getTime() > now.getTime()) {
          const saved = await manager.find(StudentAnswerEntity, { where: { attempt: { id: existing.id } }, loadRelationIds: true, order: { id: 'ASC' } });
          return { kind: 'resumed' as const, attempt: existing, now, answers: saved.map((a) => ({ questionId: a.question as any as number, choiceId: a.choice as any as number })) };
        }
        const graded = await this.finalize(manager, existing.id, quizId, now);
        return { kind: 'finished' as const, result: graded.result, gradedNow: graded.gradedNow };
      }

      // no attempt yet: the exam must have a window and now must be inside it
      if (!locked.opensAt || !locked.closesAt) {
        throw new ConflictException('This exam has no opening and closing time yet, ask your teacher');
      }
      if (now.getTime() < locked.opensAt.getTime()) {
        throw new ForbiddenException({ message: 'This exam has not opened yet', opensAt: locked.opensAt });
      }
      if (now.getTime() >= locked.closesAt.getTime()) {
        throw new ConflictException({ message: 'This exam is closed', closesAt: locked.closesAt });
      }

      // per-student timer: start + timeLimit, capped at the exam closing time.
      // (exams created without a timeLimit store the window length, so they behave as before)
      const byLimit = now.getTime() + locked.timeLimit * 60000;
      const expiresAt = new Date(Math.min(byLimit, locked.closesAt.getTime()));

      const attempt = manager.create(QuizAttemptEntity, {
        quiz: { id: quizId },
        user: { id: studentId },
        attemptNumber: 1,
        submitted: false,
        score: 0,
        passed: false,
        expiresAt,
        submittedAt: null,
      });
      const saved = await manager.save(attempt);
      return { kind: 'created' as const, attempt: saved, now, answers: [] as { questionId: number; choiceId: number }[] };
    });

    if (outcome.kind === 'finished') {
      // this call closed the attempt itself (the deadline had passed): both sides hear about it
      if (outcome.gradedNow) await this.notifyGraded(outcome.result, studentId);
      throw new ConflictException({
        message: 'This exam is already finished, you cannot start it again',
        result: outcome.result,
      });
    }
    return this.toResponse(outcome.attempt, quizId, outcome.kind === 'resumed', outcome.now, outcome.answers);
  }

  /**
   * Submit the student's attempt. Grades the answers saved on the server.
   * Calling it again returns the same result. A submit after the deadline is graded
   * the same way as an auto-submit and is stamped with the deadline time.
   */
  public async submitAttempt(attemptId: number, studentId: number): Promise<AttemptResult> {
    const graded = await this.attemptRepo.manager.transaction(async (manager) => {
      const attempt = await manager.findOne(QuizAttemptEntity, {
        where: { id: attemptId },
        loadRelationIds: true,
      });
      // someone else's attempt looks the same as a missing one
      if (!attempt || (attempt.user as any) !== studentId) throw new NotFoundException('Attempt not found');
      return this.finalize(manager, attemptId, attempt.quiz as any, new Date());
    });
    // outside the transaction: the notification must not hold the exam's own write open,
    // and must never be able to undo it
    if (graded.gradedNow) await this.notifyGraded(graded.result, studentId);
    return graded.result;
  }

  /**
   * Save (or change) the student's selected choice for one question.
   * One row per (attempt, question): a change updates it. Locks the attempt row, so it
   * is serialized with submit/auto-submit: an answer either lands before grading or is refused.
   * After the deadline nothing is saved; the attempt is graded and closed (409 with result).
   */
  public async saveAnswer(attemptId: number, studentId: number, questionId: number, choiceId: number) {
    const outcome = await this.attemptRepo.manager.transaction(async (manager) => {
      const attempt = await manager.findOne(QuizAttemptEntity, {
        where: { id: attemptId },
        loadRelationIds: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (!attempt || (attempt.user as any) !== studentId) throw new NotFoundException('Attempt not found');
      const quizId = attempt.quiz as any as number;
      const now = new Date();

      if (attempt.submitted) throw new ConflictException('This attempt is already submitted');
      if (attempt.expiresAt.getTime() <= now.getTime()) {
        const graded = await this.finalize(manager, attemptId, quizId, now);
        return { kind: 'finished' as const, result: graded.result, gradedNow: graded.gradedNow };
      }

      const question = await manager.findOne(QuestionEntity, { where: { id: questionId, quiz: { id: quizId } } });
      if (!question) throw new NotFoundException('Question not found in this exam');
      const choice = await manager.findOne(ChoiceEntity, { where: { id: choiceId, question: { id: questionId } } });
      if (!choice) throw new NotFoundException('Choice not found for this question');

      const existing = await manager.findOne(StudentAnswerEntity, { where: { attempt: { id: attemptId }, question: { id: questionId } } });
      if (existing) await manager.update(StudentAnswerEntity, existing.id, { choice: { id: choiceId } });
      else await manager.insert(StudentAnswerEntity, { attempt: { id: attemptId }, question: { id: questionId }, choice: { id: choiceId } });
      return { kind: 'saved' as const, expiresAt: attempt.expiresAt, now };
    });
    if (outcome.kind === 'finished') {
      if (outcome.gradedNow) await this.notifyGraded(outcome.result, studentId);
      throw new ConflictException({ message: 'Time has ended, your saved answers were submitted', result: outcome.result });
    }
    return { attemptId, questionId, choiceId, expiresAt: outcome.expiresAt, serverNow: outcome.now };
  }

  /**
   * The student's result. If the deadline passed and the attempt was never submitted,
   * it is graded and closed here, from the saved answers (same routine as submit).
   * Before the deadline an unsubmitted attempt has no result yet (409).
   * Only the owner can read it; it carries scores only, never the correct choices.
   */
  public async getResult(attemptId: number, studentId: number): Promise<AttemptResult> {
    const graded = await this.attemptRepo.manager.transaction(async (manager) => {
      const attempt = await manager.findOne(QuizAttemptEntity, { where: { id: attemptId }, loadRelationIds: true });
      if (!attempt || (attempt.user as any) !== studentId) throw new NotFoundException('Attempt not found');
      const quizId = attempt.quiz as any as number;
      const now = new Date();
      if (!attempt.submitted && attempt.expiresAt.getTime() > now.getTime()) {
        throw new ConflictException('The attempt is still in progress, there is no result yet');
      }
      // already submitted: finalize returns the stored result; otherwise it grades now
      return this.finalize(manager, attemptId, quizId, now);
    });
    // a result read after the deadline is also the moment the attempt got graded
    if (graded.gradedNow) await this.notifyGraded(graded.result, studentId);
    return graded.result;
  }

  /**
   * The questions a student answers. Only the student's own unfinished attempt can read them.
   * Never includes which choice is correct. If the exam shuffles, the order is derived from the
   * attempt id, so it is the same every time the student comes back.
   */
  public async getQuestions(attemptId: number, studentId: number) {
    const manager = this.attemptRepo.manager;
    const attempt = await manager.findOne(QuizAttemptEntity, { where: { id: attemptId }, loadRelationIds: true });
    if (!attempt || (attempt.user as any) !== studentId) throw new NotFoundException('Attempt not found');
    const now = new Date();
    if (attempt.submitted || attempt.expiresAt.getTime() <= now.getTime()) {
      throw new ConflictException('This attempt is finished, ask for the result instead');
    }
    const quizId = attempt.quiz as any as number;
    const quiz = await manager.findOne(QuizEntity, { where: { id: quizId } });
    if (!quiz) throw new NotFoundException('Exam not found');
    const rows = await manager.find(QuestionEntity, { where: { quiz: { id: quizId } }, relations: { choices: true } });
    const byOrder = <T extends { order: number; id: number }>(a: T, b: T) => a.order - b.order || a.id - b.id;
    let questions = [...rows].sort(byOrder);
    if (quiz.shuffleQuestions) questions = stableShuffle(questions, seedOf(attemptId));
    return {
      attemptId,
      quizId,
      expiresAt: attempt.expiresAt,
      serverNow: now,
      questions: questions.map((q) => {
        let choices = [...(q.choices ?? [])].sort(byOrder);
        if (quiz.shuffleChoices) choices = stableShuffle(choices, seedOf(attemptId, q.id));
        // explicit fields only: nothing about correctness can leak
        return { id: q.id, question: q.question, imageUrl: q.imageUrl ?? null, type: q.type, mark: q.mark, choices: choices.map((c) => ({ id: c.id, text: c.text })) };
      }),
    };
  }

  /**
   * The student's own attempt on one exam, if he has one. The exam page uses it to say
   * "you already finished this" instead of making him press start and collect a 409.
   * An attempt whose deadline passed without a submit is graded here, same as the result read.
   */
  public async getMyAttempt(quizId: number, studentId: number) {
    const attempt = await this.attemptRepo.findOne({
      where: { quiz: { id: quizId }, user: { id: studentId } },
      relations: { quiz: true },
    });
    if (!attempt) return { attempt: null };
    const now = new Date();
    const finished = attempt.submitted || attempt.expiresAt.getTime() <= now.getTime();
    const result = finished ? await this.getResult(attempt.id, studentId) : null;
    return {
      attempt: {
        attemptId: attempt.id,
        quizId,
        submitted: attempt.submitted,
        finished,
        expiresAt: attempt.expiresAt,
        result,
      },
    };
  }

  /**
   * The answers review after an exam: every question, the choice the student picked, whether
   * it was right, and the correct choice. The answer key is released only after the shared
   * exam window closes (closesAt), so nobody can read it while another student is still
   * sitting the same exam. The gate is here on the server, not only in the page.
   */
  public async getReview(attemptId: number, studentId: number) {
    const manager = this.attemptRepo.manager;
    const attempt = await manager.findOne(QuizAttemptEntity, { where: { id: attemptId }, loadRelationIds: true });
    if (!attempt || (attempt.user as any) !== studentId) throw new NotFoundException('Attempt not found');
    const quizId = attempt.quiz as any as number;
    const quiz = await manager.findOne(QuizEntity, { where: { id: quizId } });
    if (!quiz) throw new NotFoundException('Exam not found');

    // needs a result first: this also grades an attempt whose deadline passed unanswered
    const result = await this.getResult(attemptId, studentId);

    const now = new Date();
    const closesAt = quiz.closesAt ? new Date(quiz.closesAt) : null;
    if (closesAt && closesAt.getTime() > now.getTime()) {
      throw new ForbiddenException('The answers review opens after the exam closes');
    }

    const byOrder = <T extends { order: number; id: number }>(a: T, b: T) => a.order - b.order || a.id - b.id;
    let questions = [...(await manager.find(QuestionEntity, { where: { quiz: { id: quizId } }, relations: { choices: true } }))].sort(byOrder);
    // same order the student saw while answering
    if (quiz.shuffleQuestions) questions = stableShuffle(questions, seedOf(attemptId));
    const answers = await manager.find(StudentAnswerEntity, {
      where: { attempt: { id: attemptId } },
      relations: { question: true, choice: true },
    });
    const mine = new Map<number, StudentAnswerEntity>();
    for (const a of answers) mine.set(a.question.id, a);

    return {
      attemptId,
      quizId,
      result,
      reviewOpensAt: closesAt,
      questions: questions.map((q) => {
        let choices = [...(q.choices ?? [])].sort(byOrder);
        if (quiz.shuffleChoices) choices = stableShuffle(choices, seedOf(attemptId, q.id));
        const answer = mine.get(q.id);
        return {
          id: q.id,
          question: q.question,
          imageUrl: q.imageUrl ?? null,
          type: q.type,
          mark: q.mark,
          choices: choices.map((c) => ({ id: c.id, text: c.text, isCorrect: c.isCorrect === true })),
          chosenChoiceId: answer?.choice?.id ?? null,
          isCorrect: answer?.isCorrect === true,
          earnedMark: answer?.earnedMark ?? 0,
        };
      }),
    };
  }

  /**
   * Teacher's results for one exam. Any attempt whose deadline passed without a submit is
   * graded first (same routine as submit), so nobody shows up as an open zero.
   * Only the instructor who owns the exam's course, or an admin, can read it.
   * Students enrolled in the course who never started the exam are listed separately in
   * `notStarted` (they have no attempt, so no score and no pass/fail, and are not counted as zeros).
   */
  public async getExamResults(quizId: number, instructorId: number, page = 1, limit = 20, isAdmin = false) {
    const quiz = await this.quizRepo.findOne({ where: { id: quizId }, relations: { course: { Instractor: true } } });
    if (!quiz) throw new NotFoundException('Exam not found');
    if (!isAdmin && quiz.course?.Instractor?.id !== instructorId) throw new ForbiddenException('You do not own this exam');
    const pageSize = Math.min(Math.max(limit, 1), 100);
    const pageNum = Math.max(page, 1);
    const manager = this.attemptRepo.manager;

    // finalize due attempts, bounded per request; the rest are reported, not hidden
    const due = await manager.find(QuizAttemptEntity, {
      where: { quiz: { id: quizId }, submitted: false, expiresAt: LessThanOrEqual(new Date()) },
      order: { id: 'ASC' },
      loadRelationIds: true,
      take: RESULTS_FINALIZE_BATCH,
    });
    let failed = 0;
    const justGraded: { result: AttemptResult; studentId: number }[] = [];
    for (const a of due) {
      try {
        const graded = await manager.transaction((m) => this.finalize(m, a.id, quizId, new Date()));
        if (graded.gradedNow) justGraded.push({ result: graded.result, studentId: Number(a.user as any) });
      } catch {
        failed++;
      }
    }
    // the students whose time ran out while nobody was looking hear the result now. Sent together,
    // so a class of late attempts does not hold this page open one notification at a time.
    if (justGraded.length) {
      await Promise.allSettled(justGraded.map((g) => this.notifyGraded(g.result, g.studentId)));
    }
    const stillDue = await manager.count(QuizAttemptEntity, {
      where: { quiz: { id: quizId }, submitted: false, expiresAt: LessThanOrEqual(new Date()) },
    });

    const nowMs = Date.now();
    const total = await this.totalMarksOf(manager, quizId);
    const [rows, count] = await manager.findAndCount(QuizAttemptEntity, {
      where: { quiz: { id: quizId } },
      relations: { user: true },
      select: { id: true, submitted: true, expiresAt: true, score: true, passed: true, startedAt: true, submittedAt: true, user: { id: true, fullName: true, email: true } },
      order: { id: 'ASC' },
      skip: (pageNum - 1) * pageSize,
      take: pageSize,
    });
    const submitted = await manager.count(QuizAttemptEntity, { where: { quiz: { id: quizId }, submitted: true } });
    const passed = await manager.count(QuizAttemptEntity, { where: { quiz: { id: quizId }, submitted: true, passed: true } });
    const notStarted = await this.notStartedOf(manager, quizId, quiz.course?.id);
    const examClosed = !!quiz.closesAt && quiz.closesAt.getTime() <= nowMs;
    const scoreSum = (await manager.sum(QuizAttemptEntity, 'score', { quiz: { id: quizId }, submitted: true })) ?? 0;
    return {
      quizId,
      totalMarks: total,
      passMark: quiz.passMark,
      summary: {
        attempts: count,
        submitted,
        inProgress: count - submitted - stillDue,
        pendingGrading: stillDue,
        // true only when every attempt is graded or still running; averageScore, passed and failed
        // count graded (submitted) attempts only, never pending ones
        complete: stillDue === 0,
        gradedAttempts: submitted,
        passed,
        failed: submitted - passed,
        averageScore: submitted ? Math.round((scoreSum / submitted) * 100) / 100 : null,
        pendingFinalization: stillDue,
        finalizeErrors: failed,
      },
      // enrolled students with no attempt at all. 'did_not_attempt' only after the exam closed;
      // before that they can still start, so they are 'not_started'. Never a score of 0.
      notStarted: {
        count: notStarted.count,
        truncated: notStarted.count > notStarted.students.length,
        students: notStarted.students.map((u) => ({
          student: { id: u.id, fullName: u.fullName, email: u.email },
          status: examClosed ? 'did_not_attempt' : 'not_started',
          score: null,
          percentage: null,
          passed: null,
        })),
      },
      page: pageNum,
      pageSize,
      attempts: rows.map((a) => ({
        attemptId: a.id,
        student: { id: a.user.id, fullName: a.user.fullName, email: a.user.email },
        // pending_grading = the deadline passed but this attempt has not been graded yet (only when more than
        // the per-request batch were due). It has no score, it is not a zero and not a fail.
        status: a.submitted ? 'submitted' : a.expiresAt.getTime() <= nowMs ? 'pending_grading' : 'in_progress',
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
        // an open attempt has no score yet
        score: a.submitted ? a.score : null,
        percentage: a.submitted ? (total > 0 ? Math.round((a.score * 10000) / total) / 100 : 0) : null,
        passed: a.submitted ? a.passed : null,
      })),
    };
  }

  /** Students enrolled in the exam's course who have no attempt on this exam (first 100 by id, plus the total). */
  private async notStartedOf(manager: EntityManager, quizId: number, courseId?: number) {
    if (!courseId) return { count: 0, students: [] as { id: number; fullName: string; email: string }[] };
    const base = () =>
      manager
        .createQueryBuilder()
        .from('enrollments', 'e')
        .innerJoin('users', 'u', 'u.id = e."userId"')
        .where('e."courseId" = :courseId', { courseId })
        .andWhere('NOT EXISTS (SELECT 1 FROM quiz_attempt_entity a WHERE a."quizId" = :quizId AND a."userId" = u.id)', { quizId });
    const count = Number((await base().select('COUNT(DISTINCT u.id)', 'n').getRawOne())?.n ?? 0);
    const students = await base()
      .select('u.id', 'id')
      .addSelect('u."fullName"', 'fullName')
      .addSelect('u.email', 'email')
      .distinct(true)
      .orderBy('u.id', 'ASC')
      .limit(100)
      .getRawMany();
    return { count, students: students.map((r: any) => ({ id: Number(r.id), fullName: r.fullName, email: r.email })) };
  }

  /**
   * Close an attempt and grade it. Runs inside a transaction. Locks the attempt row
   * so a submit and an auto-submit racing each other grade it once.
   * `gradedNow` says this call is the one that closed the attempt, so the caller can tell both
   * sides about it after the transaction (a second call only reads the stored result).
   */
  private async finalize(manager: EntityManager, attemptId: number, quizId: number, now: Date): Promise<{ result: AttemptResult; gradedNow: boolean }> {
    const attempt = await manager.findOne(QuizAttemptEntity, {
      where: { id: attemptId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!attempt) throw new NotFoundException('Attempt not found');
    const quiz = await manager.findOne(QuizEntity, { where: { id: quizId } });
    if (!quiz) throw new NotFoundException('Exam not found');

    if (attempt.submitted) {
      return { result: this.toResult(attempt, quizId, quiz, attempt.score, await this.totalMarksOf(manager, quizId)), gradedNow: false };
    }

    const answers = await manager.find(StudentAnswerEntity, {
      where: { attempt: { id: attemptId } },
      relations: { question: { quiz: true }, choice: { question: true } },
      order: { id: 'ASC' },
    });

    // one answer per question (the latest wins); only a choice that belongs to the
    // question, on a question of this exam, can earn marks. Correctness comes from the
    // choice rows, not from what the answer row says.
    const latest = new Map<number, StudentAnswerEntity>();
    for (const a of answers) latest.set(a.question.id, a);
    let score = 0;
    const graded: StudentAnswerEntity[] = [];
    for (const a of latest.values()) {
      const valid = a.question.quiz?.id === quizId && a.choice?.question?.id === a.question.id;
      const correct = valid && a.choice.isCorrect === true;
      a.isCorrect = correct;
      a.earnedMark = correct ? a.question.mark : 0;
      score += a.earnedMark;
      graded.push(a);
    }
    if (graded.length) await manager.save(StudentAnswerEntity, graded.map(({ id, isCorrect, earnedMark }) => ({ id, isCorrect, earnedMark })));

    const total = await this.totalMarksOf(manager, quizId);
    attempt.score = score;
    attempt.passed = total > 0 ? (score * 100) / total >= quiz.passMark : quiz.passMark === 0;
    attempt.submitted = true;
    // late or auto-submit: record the deadline, not the time we noticed
    attempt.submittedAt = now.getTime() > attempt.expiresAt.getTime() ? attempt.expiresAt : now;
    const saved = await manager.save(attempt);
    return { result: this.toResult(saved, quizId, quiz, score, total), gradedNow: true };
  }

  /**
   * A closed attempt reaches both sides: the student hears his result (or that it is being held),
   * the teacher hears that a student handed in. Never throws: a notification must not break an exam.
   */
  private async notifyGraded(result: AttemptResult, studentId: number) {
    try {
      const quiz = await this.quizRepo.findOne({
        where: { id: result.quizId },
        relations: { course: { Instractor: true } },
      });
      if (!quiz) return;

      // a teacher who holds the result back until the exam closes must not have it given away here
      const message = result.resultHidden
        ? `امتحانك «${quiz.title}» اتسلّم واتصحح. النتيجة هتظهر بعد ما الامتحان يقفل.`
        : `امتحانك «${quiz.title}» اتصحح: ${result.score} من ${result.totalMarks}.`;
      await this.notifications.creatNotification(quiz.id, studentId, 'نتيجة الامتحان', message, NotificationType.QUIZ);

      const teacherId = quiz.course?.Instractor?.id;
      if (!teacherId || teacherId === studentId) return;
      const attempt = await this.attemptRepo.findOne({ where: { id: result.attemptId }, relations: { user: true } });
      const name = attempt?.user?.fullName?.trim() || 'طالب';
      await this.notifications.creatNotification(quiz.id, teacherId, 'طالب سلّم امتحان', `${name} سلّم امتحان «${quiz.title}».`, NotificationType.QUIZ);
    } catch {
      // a notification never blocks the exam itself
    }
  }

  // the real sum of the exam's question marks (does not trust a stale stored totalMarks)
  private async totalMarksOf(manager: EntityManager, quizId: number): Promise<number> {
    return (await manager.sum(QuestionEntity, 'mark', { quiz: { id: quizId } })) ?? 0;
  }

  private toResult(a: QuizAttemptEntity, quizId: number, quiz: QuizEntity, score: number, total?: number): AttemptResult {
    const totalMarks = total ?? quiz.totalMarks;
    const closesAt = quiz.closesAt ? new Date(quiz.closesAt) : null;
    // a teacher who turned "show the result immediately" off holds the score back until the exam closes.
    // An exam with no close time has nothing to wait for, so it answers straight away.
    const hidden = quiz.showResultImmediately === false && closesAt !== null && closesAt.getTime() > Date.now();
    return {
      attemptId: a.id,
      quizId,
      submitted: true,
      resultHidden: hidden,
      resultOpensAt: hidden ? closesAt : null,
      ...(hidden
        ? {}
        : {
            score,
            totalMarks,
            percentage: totalMarks > 0 ? Math.round((score * 10000) / totalMarks) / 100 : 0,
            passMark: quiz.passMark,
            passed: a.passed,
          }),
      submittedAt: a.submittedAt as Date,
      reviewOpensAt: closesAt,
      reviewAvailable: !closesAt || closesAt.getTime() <= Date.now(),
    };
  }

  private toResponse(a: QuizAttemptEntity, quizId: number, resumed: boolean, now: Date, answers: { questionId: number; choiceId: number }[]) {
    return {
      attemptId: a.id,
      quizId,
      startedAt: a.startedAt,
      expiresAt: a.expiresAt,
      serverNow: now,
      resumed,
      // only the student's own saved selections; never whether they are correct
      answers,
    };
  }
}
