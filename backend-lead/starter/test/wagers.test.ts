import request from 'supertest';
import { createApp } from '../src/app';
import { sequelize } from '../src/db/sequelize';
import { WalletTx } from '../src/db/models';
import { dec, formatMoney } from '../src/lib/money';
import '../src/db/models';

const app = createApp();

beforeAll(async () => {
  await sequelize.authenticate();
});

beforeEach(async () => {
  await sequelize.truncate({ cascade: true });
});

afterAll(async () => {
  await sequelize.close();
});

async function createMember(username: string) {
  const res = await request(app).post('/members').send({ username });
  expect(res.status).toBe(201);
  return res.body as {
    member: { id: string; username: string };
    wallet: { id: string; balance: string };
  };
}

async function completeDeposit(memberId: string, amount: string) {
  const created = await request(app).post('/deposits').send({ memberId, amount });
  expect(created.status).toBe(201);
  const cb = await request(app)
    .post('/psp/callbacks')
    .send({ pspRef: created.body.pspRef, status: 'completed', amount });
  expect(cb.status).toBe(200);
}

async function ledgerSum(walletId: string): Promise<string> {
  const rows = await WalletTx.findAll({ where: { walletId } });
  return formatMoney(rows.reduce((acc, row) => acc.plus(dec(row.amount)), dec(0)));
}

describe('POST /wallets/:walletId/wagers', () => {
  it('debits wallet, accrues turnover, and writes a ledger entry', async () => {
    const { member, wallet } = await createMember('player1');
    await completeDeposit(member.id, '50.00');

    const res = await request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '10.00' });

    expect(res.status).toBe(201);
    expect(res.body.balance).toBe(formatMoney('40.00'));
    expect(res.body.accruedTurnover).toBe(formatMoney('10.00'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('40.00'));

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('40.00'));
  });

  it('rejects a wager that would overdraw', async () => {
    const { member, wallet } = await createMember('player2');
    await completeDeposit(member.id, '5.00');

    const res = await request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '5.01' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('insufficient_funds');

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('5.00'));
    expect(await WalletTx.count({ where: { walletId: wallet.id, type: 'wager_debit' } })).toBe(0);
  });

  it('does not allow concurrent wagers to overdraw a wallet', async () => {
    const { member, wallet } = await createMember('player3');
    await completeDeposit(member.id, '10.00');

    const [a, b] = await Promise.all([
      request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '10.00' }),
      request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '10.00' }),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 422]);

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('0'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('0'));
    expect(await WalletTx.count({ where: { walletId: wallet.id, type: 'wager_debit' } })).toBe(1);
  });

  it('returns 404 for unknown wallet', async () => {
    const res = await request(app)
      .post('/wallets/00000000-0000-4000-8000-000000000000/wagers')
      .send({ amount: '1.00' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('wallet_not_found');
  });
});
