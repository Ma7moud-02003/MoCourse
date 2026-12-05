import { ExamDifficulty, GenerateExamDto } from './dtos/generate-exam.dto';

// One question as the model must return it, and as the exam screens already expect it
// (the same shape CreateQuestionDto takes when the teacher saves the exam himself).
export interface GeneratedChoice {
  text: string;
  isCorrect: boolean;
  order: number;
}

export interface GeneratedQuestion {
  type: 'mcq';
  question: string;
  mark: number;
  order: number;
  choices: GeneratedChoice[];
}

// The model is asked to answer in exactly this shape.
export const EXAM_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          choices: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                isCorrect: { type: 'boolean' },
              },
              required: ['text', 'isCorrect'],
            },
          },
        },
        required: ['question', 'choices'],
      },
    },
  },
  required: ['questions'],
} as const;

// How many choices a multiple choice question has in v1.
export const CHOICES_PER_QUESTION = 4;

const difficultyWords: Record<ExamDifficulty, string> = {
  [ExamDifficulty.EASY]: 'سهل: أسئلة مباشرة على التعريفات والأفكار الأساسية',
  [ExamDifficulty.MEDIUM]: 'متوسط: أسئلة تحتاج فهم وتطبيق، مش حفظ فقط',
  [ExamDifficulty.HARD]: 'صعب: أسئلة تحليل ومواقف ومسائل تحتاج تفكير',
};

// The words sent to the model. Everything the teacher typed goes in as the topic;
// the rest fixes the shape so the questions come back usable without cleanup.
export function buildExamPrompt(dto: GenerateExamDto): string {
  return [
    'أنت مدرس خبير بيكتب امتحانات لمدرسة ثانوية على منصة تعليمية.',
    'اكتب امتحان اختيار من متعدد حسب الطلب ده بالظبط:',
    `الطلب: ${dto.instructions.trim()}`,
    `عدد الأسئلة: ${dto.count}`,
    `المستوى: ${difficultyWords[dto.difficulty]}`,
    `كل سؤال له ${CHOICES_PER_QUESTION} اختيارات، واحدة فقط صحيحة والباقي غلط وكلهم معقولين.`,
    'اكتب بلغة الطلب: لو الطلب عربي اكتب عربي فصيح بسيط، ولو إنجليزي اكتب إنجليزي.',
    'ممنوع أي كلام خارج الأسئلة، وممنوع تكرار سؤال أو اختيار.',
    'رجّع النتيجة JSON بالمخطط المطلوب بس.',
  ].join('\n');
}

// The model's answer, checked before anything reaches the teacher.
// A question with two right answers, an empty choice or a wrong count is refused here,
// not shown as a half-broken exam.
export function parseModelQuestions(raw: string, expected: number): GeneratedQuestion[] {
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

  if (list.length !== expected) throw new Error(`expected ${expected} questions, got ${list.length}`);

  return list.map((item, index) => {
    const q = item as { question?: unknown; choices?: unknown };
    const text = typeof q.question === 'string' ? q.question.trim() : '';
    if (text.length < 5) throw new Error(`question ${index + 1} is empty`);

    const rawChoices = Array.isArray(q.choices) ? q.choices : [];
    if (rawChoices.length !== CHOICES_PER_QUESTION) {
      throw new Error(`question ${index + 1} has ${rawChoices.length} choices`);
    }

    const choices: GeneratedChoice[] = rawChoices.map((c, i) => {
      const choice = c as { text?: unknown; isCorrect?: unknown };
      const choiceText = typeof choice.text === 'string' ? choice.text.trim() : '';
      if (!choiceText) throw new Error(`question ${index + 1} has an empty choice`);
      return { text: choiceText, isCorrect: choice.isCorrect === true, order: i + 1 };
    });

    const correct = choices.filter((c) => c.isCorrect).length;
    if (correct !== 1) throw new Error(`question ${index + 1} has ${correct} correct answers`);

    const seen = new Set<string>();
    for (const c of choices) {
      const key = c.text.toLowerCase();
      if (seen.has(key)) throw new Error(`question ${index + 1} repeats a choice`);
      seen.add(key);
    }

    return { type: 'mcq' as const, question: text, mark: 1, order: index + 1, choices };
  });
}
