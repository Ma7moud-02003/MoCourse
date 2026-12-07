/**
 * Where a monthly platform-commission invoice stands.
 * Stored as varchar (not a PostgreSQL enum) so a new state never needs an ALTER TYPE migration.
 */
export enum CommissionInvoiceStatus {
  PENDING = 'pending', // مستحقة ولسه متدفعتش
  SUBMITTED = 'submitted', // المدرس قال إنه حوّل، ومستني تأكيد الإدارة
  PAID = 'paid', // الإدارة أكدت الدفع
  FREE = 'free', // أول شهر للمدرس: مجاني، مفيش مبلغ
  VOID = 'void', // اتلغت: مبقى فيه أرباح على الشهر ده
}
