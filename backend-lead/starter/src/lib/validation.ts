import { z } from 'zod';
import { isPositiveMoney } from './money';

export const moneyString = z
  .string()
  .min(1)
  .refine(isPositiveMoney, { message: 'must be a positive decimal string' });

export const uuidString = z.string().uuid();
