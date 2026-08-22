import { Router } from 'express';
import { z } from 'zod';
import { moneyString, uuidString } from '../lib/validation';
import * as wagerService from '../services/wagerService';

export const walletsRouter = Router();

const wagerBody = z.object({
  amount: moneyString,
});

walletsRouter.post('/:walletId/wagers', async (req, res, next) => {
  try {
    const walletId = uuidString.parse(req.params.walletId);
    const body = wagerBody.parse(req.body);
    const result = await wagerService.placeWager(walletId, body.amount);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
