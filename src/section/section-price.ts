import { BadRequestException } from '@nestjs/common';

/**
 * Section price rules: empty or 0 means "not sold on its own". A discount needs a price and must be lower than it.
 */
export function normalizeSectionPrices(price?: number | null, discountPrice?: number | null): { price: number | null; discountPrice: number | null } {
  const p = price == null || Number(price) === 0 ? null : Number(price);
  const d = discountPrice == null || Number(discountPrice) === 0 ? null : Number(discountPrice);
  if (p == null) {
    return { price: null, discountPrice: null };
  }
  if (d != null && d >= p) throw new BadRequestException('Section discount price must be lower than its price');
  return { price: p, discountPrice: d };
}
