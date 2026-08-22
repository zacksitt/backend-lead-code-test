import { sequelize } from '../db/sequelize';
import { FundingTx, Member } from '../db/models';
import { AppError } from '../lib/errors';
import { dec, formatMoney } from '../lib/money';
import { appendLedger, lockWalletByMemberId } from './walletLedger';

export async function createWithdrawal(input: {
  memberId: string;
  amount: string;
}): Promise<{ id: string; status: string; balance: string }> {
  return sequelize.transaction(async (t) => {
    const member = await Member.findByPk(input.memberId, { transaction: t });
    if (!member) {
      throw new AppError(404, 'member_not_found');
    }

    const wallet = await lockWalletByMemberId(input.memberId, t);
    const debit = dec(input.amount);
    const required = dec(wallet.requiredTurnover);
    const accrued = dec(wallet.accruedTurnover);

    if (accrued.lt(required)) {
      throw new AppError(422, 'turnover_requirement_not_met', {
        requiredTurnover: formatMoney(required),
        accruedTurnover: formatMoney(accrued),
        outstanding: formatMoney(required.minus(accrued)),
      });
    }

    if (dec(wallet.balance).lt(debit)) {
      throw new AppError(422, 'insufficient_funds', { balance: formatMoney(wallet.balance) });
    }

    const funding = await FundingTx.create(
      {
        memberId: member.id,
        walletId: wallet.id,
        type: 'withdrawal',
        status: 'pending',
        amount: formatMoney(debit),
        pspRef: null,
        turnoverMultiplier: null,
      },
      { transaction: t },
    );

    await appendLedger(
      wallet,
      {
        type: 'withdrawal_debit',
        signedAmount: debit.negated(),
        fundingTxId: funding.id,
      },
      t,
    );

    return { id: funding.id, status: funding.status, balance: wallet.balance };
  });
}
