import { ExamDifficulty, ExamQuestionType } from './dtos/generate-exam.dto';

// One question as the model must return it, and as the exam screens already expect it
// (the same shape CreateQuestionDto takes when the teacher saves the exam himself).
export interface DraftChoice {
  text: string;
  isCorrect: boolean;
}

export interface DraftQuestion {
  type: 'mcq' | 'true_false';
  question: string;
  mark: number;
  choices: DraftChoice[];
}

export interface PromptInput {
  sourceText?: string;
  topic?: string;
  grade?: string;
  note?: string;
  count: number;
  type: ExamQuestionType;
  difficulty: ExamDifficulty;
  /** The lesson was longer than what fits in the request, so the model sees only its start. */
  truncated?: boolean;
}

// How many choices each kind has.
export const MCQ_CHOICES = 4;
export const TRUE_FALSE_CHOICES = 2;

const difficultyWords: Record<ExamDifficulty, string> = {
  [ExamDifficulty.EASY]: 'سهل: أسئلة مباشرة على التعريفات والأفكار الأساسية',
  [ExamDifficulty.MEDIUM]: 'متوسط: أسئلة تحتاج فهم وتطبيق، مش حفظ فقط',
  [ExamDifficulty.HARD]: 'صعب: أسئلة تحليل ومواقف ومسائل تحتاج تفكير',
};

const typeWords: Record<ExamQuestionType, string> = {
  mcq: `كل سؤال اختيار من متعدد بـ${MCQ_CHOICES} اختيارات: واحدة صحيحة والباقي غلط وكلهم معقولين`,
  true_false: 'كل سؤال صح أو خطأ، باختيارين بس: "صح" و"خطأ"',
  mixed: `خلّي الأسئلة متنوعة: بعضها اختيار من متعدد بـ${MCQ_CHOICES} اختيارات وبعضها صح أو خطأ باختيارين`,
};

const SHAPE_EXAMPLE =
  '{"questions":[{"type":"mcq","question":"...","choices":[{"text":"...","isCorrect":true},{"text":"...","isCorrect":false},{"text":"...","isCorrect":false},{"text":"...","isCorrect":false}]}]}';

// The words sent to the model. When the teacher uploaded a lesson, that text is the only source;
// otherwise the topic and grade he typed are. The rest fixes the shape so the questions come back
// usable without cleanup.
export function buildExamPrompt(input: PromptInput): string {
  const lines: string[] = [
    'أنت مدرس خبير بيكتب أسئلة امتحانات لمدرسة ثانوية على منصة تعليمية.',
  ];

  const source = (input.sourceText ?? '').trim();
  if (source) {
    lines.push(
      'اكتب الأسئلة من المحتوى اللي تحت بس. ممنوع تعتمد على العنوان أو أي معلومة من برّه المحتوى، ولو المحتوى مش كفاية لعدد الأسئلة اطلب أسئلة من اللي فيه بس.',
    );
    lines.push('--- بداية المحتوى ---');
    lines.push(source);
    lines.push('--- نهاية المحتوى ---');
    if (input.truncated) {
      lines.push(
        'المحتوى ده أول جزء من درس أطول، والباقي مقصوص. اكتب الأسئلة من الجزء الظاهر بس.',
      );
    }
  } else {
    lines.push(`الموضوع: ${(input.topic ?? '').trim()}`);
    if (input.grade?.trim()) lines.push(`الصف الدراسي: ${input.grade.trim()}`);
  }

  lines.push(`عدد الأسئلة: ${input.count}`);
  lines.push(typeWords[input.type]);
  lines.push(`المستوى: ${difficultyWords[input.difficulty]}`);
  if (input.note?.trim()) lines.push(`ملاحظة المدرس: ${input.note.trim()}`);

  lines.push(
    'اكتب بنفس لغة المحتوى: عربي فصيح بسيط لو المحتوى عربي، وإنجليزي لو إنجليزي.',
  );
  lines.push('ممنوع أي كلام خارج الأسئلة، وممنوع تكرار سؤال أو اختيار.');
  lines.push(
    'كل سؤال له إجابة صحيحة واحدة بس، وكل سؤال له نفس عدد الاختيارات المطلوب فوق.',
  );
  lines.push(`رجّع JSON بالمخطط ده بالظبط: ${SHAPE_EXAMPLE}`);
  lines.push(
    'وفي أسئلة الصح والخطأ استخدم الشكل ده: {"type":"true_false","question":"...","choices":[{"text":"صح","isCorrect":true},{"text":"خطأ","isCorrect":false}]}',
  );

  return lines.join('\n');
}

function clean(text: unknown): string {
  return typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
}

// The model's answer, checked before anything reaches the teacher.
// A question with two right answers, an empty choice or a wrong count is refused here,
// not shown as a half-broken exam.
export function parseModelQuestions(
  raw: string,
  options: { count: number; type: ExamQuestionType },
): DraftQuestion[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('the model did not return JSON');
  }

  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as { questions?: unknown })?.questions)
      ? (data as { questions: unknown[] }).questions
      : null;
  if (!list) throw new Error('the model returned no questions');
  if (list.length !== options.count) {
    throw new Error(`expected ${options.count} questions, got ${list.length}`);
  }

  return list.map((item, index) => {
    const q = item as { type?: unknown; question?: unknown; choices?: unknown };
    const text = clean(q.question);
    if (text.length < 5) throw new Error(`question ${index + 1} is empty`);

    // Mixed exams: the model says which kind each question is. A single-kind exam keeps the kind
    // the teacher asked for, whatever the model wrote.
    let kind: 'mcq' | 'true_false' =
      options.type === 'true_false'
        ? 'true_false'
        : options.type === 'mcq'
          ? 'mcq'
          : 'mcq';
    if (options.type === 'mixed') {
      const said =
        typeof q.type === 'string' ? q.type.trim().toLowerCase() : '';
      kind =
        said === 'true_false' || said === 'truefalse' || said === 'true-false'
          ? 'true_false'
          : 'mcq';
    }

    const wanted = kind === 'mcq' ? MCQ_CHOICES : TRUE_FALSE_CHOICES;
    const rawChoices = Array.isArray(q.choices) ? q.choices : [];
    if (rawChoices.length !== wanted) {
      throw new Error(`question ${index + 1} has ${rawChoices.length} choices`);
    }

    const choices: DraftChoice[] = rawChoices.map((c) => {
      const choice = c as { text?: unknown; isCorrect?: unknown };
      const choiceText = clean(choice.text);
      if (!choiceText)
        throw new Error(`question ${index + 1} has an empty choice`);
      return { text: choiceText, isCorrect: choice.isCorrect === true };
    });

    const correct = choices.filter((c) => c.isCorrect).length;
    if (correct !== 1)
      throw new Error(`question ${index + 1} has ${correct} correct answers`);

    const seen = new Set<string>();
    for (const c of choices) {
      const key = c.text.toLowerCase();
      if (seen.has(key))
        throw new Error(`question ${index + 1} repeats a choice`);
      seen.add(key);
    }

    return { type: kind, question: text, mark: 1, choices };
  });
}
