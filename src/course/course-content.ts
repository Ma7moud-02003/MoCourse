/**
 * "Real content": a lesson that has something to open. A video needs its video, a PDF its file, a text
 * lesson its text. A lesson row with nothing behind it (created, never uploaded) does not count, and
 * neither does anything inside a unit the teacher deleted.
 * One SQL fragment, so the publish rule, the public list and the purchase check can never disagree.
 */
export const REAL_LESSON_SQL = `(
  (l.type = 'video' AND l."videoUrl" IS NOT NULL AND btrim(l."videoUrl") <> '')
  OR (l.type = 'pdf' AND l."pdfUrl" IS NOT NULL AND btrim(l."pdfUrl") <> '')
  OR (l.type = 'text' AND l.content IS NOT NULL AND btrim(l.content) <> '')
)`;

/** EXISTS(...) true when the course whose id is `courseIdSql` has at least one real lesson in a live unit. */
export const courseHasContentSql = (courseIdSql: string) => `EXISTS (
  SELECT 1 FROM sections s JOIN lessons l ON l."sectionId" = s.id
  WHERE s."courseId" = ${courseIdSql} AND s."deletedAt" IS NULL AND ${REAL_LESSON_SQL}
)`;

export const EMPTY_COURSE_MESSAGE = 'لازم الكورس يكون فيه وحدة واحدة على الأقل فيها درس واحد على الأقل بمحتوى (فيديو أو ملف أو نص) قبل ما تنشره';
