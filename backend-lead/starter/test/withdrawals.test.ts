import request from 'supertest';
import { createApp } from '../src/app';
import { sequelize } from '../src/db/sequelize';
import { FundingTx, WalletTx } from '../src/db/models';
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

async function completeDeposit(memberId: string, amount: string, turnoverMultiplier = 1) {
  const created = await request(app).post('/deposits').send({ memberId, amount, turnoverMultiplier });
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

describe('POST /withdrawals', () => {
  it('blocks withdrawal until accrued turnover meets the requirement', async () => {
    const { member, wallet } = await createMember('cashier1');
    await completeDeposit(member.id, '100.00', 2);
    await completeDeposit(member.id, '150.00', 0);

    const blocked = await request(app).post('/withdrawals').send({
      memberId: member.id,
      amount: '50.00',
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toBe('turnover_requirement_not_met');
    expect(blocked.body.outstanding).toBe(formatMoney('200.00'));

    const firstWager = await request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '100.00' });
    expect(firstWager.status).toBe(201);

    const stillBlocked = await request(app).post('/withdrawals').send({
      memberId: member.id,
      amount: '50.00',
    });
    expect(stillBlocked.status).toBe(422);
    expect(stillBlocked.body.outstanding).toBe(formatMoney('100.00'));

    const secondWager = await request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '100.00' });
    expect(secondWager.status).toBe(201);

    const allowed = await request(app).post('/withdrawals').send({
      memberId: member.id,
      amount: '50.00',
    });
    expect(allowed.status).toBe(201);
    expect(allowed.body.status).toBe('pending');
    expect(allowed.body.balance).toBe(formatMoney('0.00'));

    const funding = await FundingTx.findByPk(allowed.body.id);
    expect(funding?.type).toBe('withdrawal');
    expect(funding?.status).toBe('pending');
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('0.00'));
  });

  it('rejects withdrawal when turnover is met but balance is insufficient', async () => {
    const { member, wallet } = await createMember('cashier2');
    await completeDeposit(member.id, '100.00', 1);
    await request(app).post(`/wallets/${wallet.id}/wagers`).send({ amount: '100.00' });

    const res = await request(app).post('/withdrawals').send({
      memberId: member.id,
      amount: '1.00',
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('insufficient_funds');
  });

  it('returns 404 for unknown member', async () => {
    const res = await request(app).post('/withdrawals').send({
      memberId: '00000000-0000-4000-8000-000000000000',
      amount: '10.00',
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('member_not_found');
  });
});
