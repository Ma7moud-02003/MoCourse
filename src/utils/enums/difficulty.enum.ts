// How hard a question is. The teacher picks it when he writes the question, and the exam builder
// uses it to pick a balanced set (for example 5 easy, 10 medium, 5 hard).
export enum QuestionDifficulty {
  EASY = 'easy',
  MEDIUM = 'medium',
  HARD = 'hard',
}

// The Arabic the teacher sees. Kept next to the enum so the API and the screens never disagree.
export const DIFFICULTY_LABELS_AR: Record<QuestionDifficulty, string> = {
  [QuestionDifficulty.EASY]: 'سهل',
  [QuestionDifficulty.MEDIUM]: 'متوسط',
  [QuestionDifficulty.HARD]: 'صعب',
};

export const DIFFICULTIES_IN_ORDER: QuestionDifficulty[] = [
  QuestionDifficulty.EASY,
  QuestionDifficulty.MEDIUM,
  QuestionDifficulty.HARD,
];
