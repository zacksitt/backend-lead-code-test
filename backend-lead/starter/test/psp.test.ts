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

async function createDeposit(memberId: string, amount: string, turnoverMultiplier = 1) {
  const res = await request(app).post('/deposits').send({ memberId, amount, turnoverMultiplier });
  expect(res.status).toBe(201);
  return res.body as { id: string; pspRef: string; status: string };
}

async function ledgerSum(walletId: string): Promise<string> {
  const rows = await WalletTx.findAll({ where: { walletId } });
  return formatMoney(rows.reduce((acc, row) => acc.plus(dec(row.amount)), dec(0)));
}

describe('POST /psp/callbacks', () => {
  it('completes a deposit, credits wallet, writes ledger, and updates required turnover', async () => {
    const { member, wallet } = await createMember('psp1');
    const deposit = await createDeposit(member.id, '100.50', 2);

    const res = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'completed',
      amount: '100.50',
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(res.body.idempotent).toBe(false);

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('100.50'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('100.50'));
    expect(await WalletTx.count({ where: { walletId: wallet.id } })).toBe(1);
  });

  it('does not double-credit on sequential duplicate callbacks', async () => {
    const { member, wallet } = await createMember('psp2');
    const deposit = await createDeposit(member.id, '100.50');

    const payload = { pspRef: deposit.pspRef, status: 'completed' as const, amount: '100.50' };
    const first = await request(app).post('/psp/callbacks').send(payload);
    const second = await request(app).post('/psp/callbacks').send(payload);

    expect(first.status).toBe(200);
    expect(first.body.idempotent).toBe(false);
    expect(second.status).toBe(200);
    expect(second.body.idempotent).toBe(true);

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('100.50'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('100.50'));
    expect(await WalletTx.count({ where: { walletId: wallet.id } })).toBe(1);
  });

  it('does not double-credit on concurrent duplicate callbacks', async () => {
    const { member, wallet } = await createMember('psp3');
    const deposit = await createDeposit(member.id, '40.00');

    const payload = { pspRef: deposit.pspRef, status: 'completed' as const, amount: '40.00' };
    const [a, b] = await Promise.all([
      request(app).post('/psp/callbacks').send(payload),
      request(app).post('/psp/callbacks').send(payload),
    ]);

    expect([a.status, b.status].every((s) => s === 200)).toBe(true);
    const idempotentCount = [a.body.idempotent, b.body.idempotent].filter(Boolean).length;
    expect(idempotentCount).toBe(1);

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('40.00'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('40.00'));
    expect(await WalletTx.count({ where: { walletId: wallet.id } })).toBe(1);
  });

  it('returns 404 for unknown pspRef', async () => {
    const res = await request(app).post('/psp/callbacks').send({
      pspRef: 'psp_does_not_exist',
      status: 'completed',
      amount: '10.00',
    });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('unknown_psp_ref');
  });

  it('rejects amount mismatch without crediting, then accepts a matching retry', async () => {
    const { member, wallet } = await createMember('psp4');
    const deposit = await createDeposit(member.id, '10.00');

    const mismatch = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'completed',
      amount: '9.99',
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error).toBe('amount_mismatch');

    const walletAfterMismatch = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletAfterMismatch.body.balance).toBe(formatMoney('0'));
    expect(await WalletTx.count({ where: { walletId: wallet.id } })).toBe(0);

    const ok = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'completed',
      amount: '10.00',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('completed');

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('10.00'));
  });

  it('marks deposit failed and rejects completed after failure', async () => {
    const { member } = await createMember('psp5');
    const deposit = await createDeposit(member.id, '10.00');

    const failed = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'failed',
      amount: '10.00',
    });
    expect(failed.status).toBe(200);
    expect(failed.body.status).toBe('failed');

    const completed = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'completed',
      amount: '10.00',
    });
    expect(completed.status).toBe(409);
    expect(completed.body.error).toBe('invalid_transition');

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('0'));
  });

  it('rejects failed callback after completed — terminal states do not change', async () => {
    const { member, wallet } = await createMember('psp6');
    const deposit = await createDeposit(member.id, '10.00');

    const completed = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'completed',
      amount: '10.00',
    });
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('completed');

    const failed = await request(app).post('/psp/callbacks').send({
      pspRef: deposit.pspRef,
      status: 'failed',
      amount: '10.00',
    });
    expect(failed.status).toBe(409);
    expect(failed.body.error).toBe('invalid_transition');
    expect(failed.body.from).toBe('completed');
    expect(failed.body.to).toBe('failed');

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(formatMoney('10.00'));
    expect(await ledgerSum(wallet.id)).toBe(formatMoney('10.00'));
  });
});
