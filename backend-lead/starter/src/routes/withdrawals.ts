import { Router } from 'express';
import { z } from 'zod';
import { moneyString, uuidString } from '../lib/validation';
import * as withdrawalService from '../services/withdrawalService';

export const withdrawalsRouter = Router();

const createWithdrawalBody = z.object({
  memberId: uuidString,
  amount: moneyString,
});

withdrawalsRouter.post('/', async (req, res, next) => {
  try {
    const body = createWithdrawalBody.parse(req.body);
    const result = await withdrawalService.createWithdrawal(body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
