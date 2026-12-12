export enum NotificationType {
    PURCHASE = 'purchase',
    ENROLLMENT = 'enrollment',
    COURSE = 'course',
    CERTIFICATE = 'certificate',
    QUIZ = 'quiz',
    SYSTEM = 'system',
    // a new message from a teacher or a student
    MESSAGE = 'message',
    // a message an admin sends to one teacher or to all of them
    ANNOUNCEMENT = 'announcement',
    // a new homework on a lesson, and the teacher's correction of a solution
    HOMEWORK = 'homework',
    // the teacher's monthly platform dues: the invoice is due in a few days
    COMMISSION = 'commission',
    // a book a student asked to buy, and the teacher's answer (a book sale, not a course sale)
    BOOK = 'book'
}
