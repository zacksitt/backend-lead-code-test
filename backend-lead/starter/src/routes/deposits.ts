import { Router } from 'express';
import { z } from 'zod';
import { moneyString, uuidString } from '../lib/validation';
import * as depositService from '../services/depositService';

export const depositsRouter = Router();

const createDepositBody = z.object({
  memberId: uuidString,
  amount: moneyString,
  turnoverMultiplier: z.number().int().min(0).optional().default(1),
});

depositsRouter.post('/', async (req, res, next) => {
  try {
    const body = createDepositBody.parse(req.body);
    const result = await depositService.createDeposit(body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
