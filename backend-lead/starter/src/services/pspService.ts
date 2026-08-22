import { sequelize } from '../db/sequelize';
import { FundingTx } from '../db/models';
import { AppError } from '../lib/errors';
import { dec, formatMoney } from '../lib/money';
import { appendLedger, lockWallet } from './walletLedger';

export async function handlePspCallback(input: {
  pspRef: string;
  status: 'completed' | 'failed';
  amount: string;
}): Promise<{ id: string; status: string; idempotent: boolean }> {
  try {
    return await sequelize.transaction(async (t) => {
      const funding = await FundingTx.findOne({
        where: { pspRef: input.pspRef },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });

      if (!funding) {
        throw new AppError(404, 'unknown_psp_ref');
      }

      if (funding.status !== 'pending') {
        // completed and failed are terminal — only an identical callback is allowed (idempotent retry)
        if (funding.status === input.status) {
          return { id: funding.id, status: funding.status, idempotent: true };
        }
        throw new AppError(409, 'invalid_transition', {
          from: funding.status,
          to: input.status,
        });
      }

      if (!dec(input.amount).eq(dec(funding.amount))) {
        throw new AppError(409, 'amount_mismatch', {
          expected: formatMoney(funding.amount),
          received: formatMoney(input.amount),
        });
      }

      if (input.status === 'failed') {
        funding.status = 'failed';
        await funding.save({ transaction: t });
        return { id: funding.id, status: funding.status, idempotent: false };
      }

      const wallet = await lockWallet(funding.walletId, t);
      await appendLedger(
        wallet,
        {
          type: 'deposit_credit',
          signedAmount: dec(funding.amount),
          fundingTxId: funding.id,
        },
        t,
      );

      const multiplier = funding.turnoverMultiplier ?? 1;
      wallet.requiredTurnover = formatMoney(
        dec(wallet.requiredTurnover).plus(dec(funding.amount).times(multiplier)),
      );
      await wallet.save({ transaction: t });

      funding.status = 'completed';
      await funding.save({ transaction: t });

      return { id: funding.id, status: funding.status, idempotent: false };
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'duplicate_ledger_entry') {
      const funding = await FundingTx.findOne({ where: { pspRef: input.pspRef } });
      if (funding) {
        return { id: funding.id, status: funding.status, idempotent: true };
      }
    }
    throw err;
  }
}
