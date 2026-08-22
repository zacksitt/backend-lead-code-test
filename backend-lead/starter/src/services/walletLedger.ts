import { Transaction, UniqueConstraintError } from 'sequelize';
import { Wallet, WalletTx } from '../db/models';
import { AppError } from '../lib/errors';
import { dec, formatMoney } from '../lib/money';

export async function lockWallet(walletId: string, t: Transaction): Promise<Wallet> {
  const wallet = await Wallet.findByPk(walletId, { transaction: t, lock: t.LOCK.UPDATE });
  if (!wallet) {
    throw new AppError(404, 'wallet_not_found');
  }
  return wallet;
}

export async function lockWalletByMemberId(memberId: string, t: Transaction): Promise<Wallet> {
  const wallet = await Wallet.findOne({
    where: { memberId },
    transaction: t,
    lock: t.LOCK.UPDATE,
  });
  if (!wallet) {
    throw new AppError(404, 'wallet_not_found');
  }
  return wallet;
}

export async function appendLedger(
  wallet: Wallet,
  params: {
    type: 'deposit_credit' | 'wager_debit' | 'withdrawal_debit';
    signedAmount: ReturnType<typeof dec>;
    fundingTxId?: string;
  },
  t: Transaction,
): Promise<void> {
  const next = dec(wallet.balance).plus(params.signedAmount);
  if (next.lt(0)) {
    throw new AppError(422, 'insufficient_funds', { balance: formatMoney(wallet.balance) });
  }

  wallet.balance = formatMoney(next);
  await wallet.save({ transaction: t });

  try {
    await WalletTx.create(
      {
        walletId: wallet.id,
        type: params.type,
        amount: formatMoney(params.signedAmount),
        balanceAfter: wallet.balance,
        fundingTxId: params.fundingTxId ?? null,
      },
      { transaction: t },
    );
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new AppError(409, 'duplicate_ledger_entry');
    }
    throw err;
  }
}
