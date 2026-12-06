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
  /** One of several calls on the same lesson: which share of it this call covers. */
  focus?: { part: number; of: number };
  /** Questions already written: the new ones must be different. */
  avoid?: string[];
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
  if (input.focus && input.focus.of > 1) {
    lines.push(
      `قسّم المحتوى لـ ${input.focus.of} أجزاء متساوية، واكتب أسئلة الدفعة دي من الجزء رقم ${input.focus.part} بس، عشان الأسئلة ماتتكررش مع دفعات تانية.`,
    );
  }
  if (input.avoid?.length) {
    lines.push('الأسئلة دي اتكتبت قبل كده، ممنوع تكرارها أو تكرار فكرتها:');
    for (const q of input.avoid) lines.push(`- ${q}`);
  }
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

// The model's answer with the JSON pulled out of it. Models wrap JSON in ```json fences, put a
// sentence before it, or answer with the questions array on its own; all of those are still the
// answer, so the text is cut down to the JSON before it is parsed. Anything with no JSON in it
// throws.
export function extractJsonText(raw: string): string {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('the model returned nothing');

  const unfenced = text
    .replace(/^```[a-zA-Z]*\s*/m, '')
    .replace(/```\s*$/m, '')
    .trim();

  const candidates = [text, unfenced];
  for (const candidate of candidates) {
    const first = candidate.search(/[[{]/);
    if (first < 0) continue;
    const opener = candidate[first];
    const closer = opener === '{' ? '}' : ']';
    const last = candidate.lastIndexOf(closer);
    if (last > first) {
      const slice = candidate.slice(first, last + 1);
      try {
        JSON.parse(slice);
        return slice;
      } catch {
        // keep trying: the next candidate may be cleaner
      }
    }
  }
  try {
    JSON.parse(unfenced);
    return unfenced;
  } catch {
    throw new Error('the model did not return JSON');
  }
}

// One question from the model, turned into the shape the exam screens expect, or null when it is
// not usable. A question with two right answers, an empty choice or a repeated choice is thrown
// away here; the rest of the exam still reaches the teacher.
function readQuestion(
  item: unknown,
  index: number,
  type: ExamQuestionType,
): DraftQuestion | null {
  const q = (item ?? {}) as { type?: unknown; question?: unknown; choices?: unknown };
  const text = clean(q.question);
  if (text.length < 5) return null;

  // Mixed exams: the model says which kind each question is. A single-kind exam keeps the kind
  // the teacher asked for, whatever the model wrote.
  let kind: 'mcq' | 'true_false' = type === 'true_false' ? 'true_false' : 'mcq';
  if (type === 'mixed') {
    const said = typeof q.type === 'string' ? q.type.trim().toLowerCase() : '';
    kind =
      said === 'true_false' || said === 'truefalse' || said === 'true-false' || said === 'tf'
        ? 'true_false'
        : 'mcq';
  }

  const rawChoices = Array.isArray(q.choices) ? q.choices : [];
  // Two choices that are the words for true and false mean a true/false question, whatever the
  // model labelled it.
  const looksTrueFalse =
    rawChoices.length === 2 &&
    rawChoices.every((c) => /^(صح|خطأ|صحيح|خطا|true|false)$/i.test(clean((c as { text?: unknown }).text)));
  if (type === 'mixed' && looksTrueFalse) kind = 'true_false';

  const wanted = kind === 'mcq' ? MCQ_CHOICES : TRUE_FALSE_CHOICES;
  if (rawChoices.length !== wanted) return null;

  const choices: DraftChoice[] = [];
  const seen = new Set<string>();
  for (const c of rawChoices) {
    const choice = c as { text?: unknown; isCorrect?: unknown };
    const choiceText = clean(choice.text);
    if (!choiceText) return null;
    const key = choiceText.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    choices.push({ text: choiceText, isCorrect: choice.isCorrect === true });
  }

  const correct = choices.filter((c) => c.isCorrect).length;
  if (correct !== 1) return null;

  // Two questions that say the same thing are one question.
  void index;
  return { type: kind, question: text, mark: 1, choices };
}

// The model's answer, checked before anything reaches the teacher.
// Every question is read on its own: the ones that are usable are kept, the ones that are broken
// (two right answers, a repeated choice, a missing choice) are dropped, and only an answer with
// nothing usable in it is refused. The teacher asked for `count` questions; fewer come back when
// the model wrote fewer good ones.
export function parseModelQuestions(
  raw: string,
  options: { count: number; type: ExamQuestionType },
): DraftQuestion[] {
  const data: unknown = JSON.parse(extractJsonText(raw));

  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as { questions?: unknown })?.questions)
      ? (data as { questions: unknown[] }).questions
      : null;
  if (!list) throw new Error('the model returned no questions');

  const questions: DraftQuestion[] = [];
  const seenQuestions = new Set<string>();
  for (let i = 0; i < list.length && questions.length < options.count; i++) {
    const question = readQuestion(list[i], i, options.type);
    if (!question) continue;
    const key = question.question.toLowerCase();
    if (seenQuestions.has(key)) continue;
    seenQuestions.add(key);
    questions.push(question);
  }

  if (!questions.length) throw new Error('no usable question in the model answer');
  return questions;
}


const wordsOf = (t: string) =>
  new Set(t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 || /\d/.test(w)));

/** True when two questions say nearly the same thing (most of their words are shared). */
export function sameQuestion(a: string, b: string): boolean {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.size || !y.size) return a.trim() === b.trim();
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size) >= 0.8;
}
