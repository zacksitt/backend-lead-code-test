import { sequelize } from '../db/sequelize';
import { AppError } from '../lib/errors';
import { dec, formatMoney } from '../lib/money';
import { appendLedger, lockWallet } from './walletLedger';

export async function placeWager(
  walletId: string,
  amount: string,
): Promise<{ balance: string; accruedTurnover: string }> {
  return sequelize.transaction(async (t) => {
    const wallet = await lockWallet(walletId, t);
    const debit = dec(amount);

    if (dec(wallet.balance).lt(debit)) {
      throw new AppError(422, 'insufficient_funds', { balance: formatMoney(wallet.balance) });
    }

    await appendLedger(wallet, { type: 'wager_debit', signedAmount: debit.negated() }, t);
    wallet.accruedTurnover = formatMoney(dec(wallet.accruedTurnover).plus(debit));
    await wallet.save({ transaction: t });

    return { balance: wallet.balance, accruedTurnover: wallet.accruedTurnover };
  });
}
