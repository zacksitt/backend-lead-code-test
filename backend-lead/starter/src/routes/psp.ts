import { Router } from 'express';
import { z } from 'zod';
import { moneyString } from '../lib/validation';
import * as pspService from '../services/pspService';

export const pspRouter = Router();

const callbackBody = z.object({
  pspRef: z.string().min(1),
  status: z.enum(['completed', 'failed']),
  amount: moneyString,
});

pspRouter.post('/callbacks', async (req, res, next) => {
  try {
    const body = callbackBody.parse(req.body);
    const result = await pspService.handlePspCallback(body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
