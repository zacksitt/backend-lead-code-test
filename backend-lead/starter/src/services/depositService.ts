import { randomUUID } from 'node:crypto';
import { FundingTx, Member, Wallet } from '../db/models';
import { AppError } from '../lib/errors';
import { formatMoney } from '../lib/money';

export async function createDeposit(input: {
  memberId: string;
  amount: string;
  turnoverMultiplier: number;
}): Promise<{ id: string; pspRef: string; status: string }> {
  const member = await Member.findByPk(input.memberId);
  if (!member) {
    throw new AppError(404, 'member_not_found');
  }

  const wallet = await Wallet.findOne({ where: { memberId: input.memberId } });
  if (!wallet) {
    throw new AppError(404, 'wallet_not_found');
  }

  const funding = await FundingTx.create({
    memberId: member.id,
    walletId: wallet.id,
    type: 'deposit',
    status: 'pending',
    amount: formatMoney(input.amount),
    pspRef: `psp_${randomUUID()}`,
    turnoverMultiplier: input.turnoverMultiplier,
  });

  return {
    id: funding.id,
    pspRef: funding.pspRef as string,
    status: funding.status,
  };
}
