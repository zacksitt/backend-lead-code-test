import request from 'supertest';
import { createApp } from '../src/app';
import { sequelize } from '../src/db/sequelize';
import { FundingTx } from '../src/db/models';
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

describe('POST /deposits', () => {
  it('creates a pending deposit without moving money', async () => {
    const { member, wallet } = await createMember('depositor1');

    const res = await request(app).post('/deposits').send({
      memberId: member.id,
      amount: '100.50',
      turnoverMultiplier: 1,
    });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.pspRef).toMatch(/^psp_/);
    expect(res.body.status).toBe('pending');

    const funding = await FundingTx.findByPk(res.body.id);
    expect(funding).not.toBeNull();
    expect(funding?.type).toBe('deposit');
    expect(funding?.status).toBe('pending');
    expect(funding?.amount).toBe('100.500000000000000000');
    expect(funding?.turnoverMultiplier).toBe(1);

    const walletRes = await request(app).get(`/members/${member.id}/wallet`);
    expect(walletRes.body.balance).toBe(wallet.balance);
  });

  it('defaults turnoverMultiplier to 1', async () => {
    const { member } = await createMember('depositor2');

    const res = await request(app).post('/deposits').send({
      memberId: member.id,
      amount: '10.00',
    });

    expect(res.status).toBe(201);
    const funding = await FundingTx.findByPk(res.body.id);
    expect(funding?.turnoverMultiplier).toBe(1);
  });

  it('returns 404 for unknown member', async () => {
    const res = await request(app).post('/deposits').send({
      memberId: '00000000-0000-4000-8000-000000000000',
      amount: '10.00',
    });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('member_not_found');
  });

  it('rejects invalid amount', async () => {
    const { member } = await createMember('depositor3');

    const res = await request(app).post('/deposits').send({
      memberId: member.id,
      amount: '-5.00',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('validation_error');
  });
});
