# DECISIONS.md

Key trade-offs for the Backend Lead take-home. Details for multi-PSP design are in `DESIGN-PSP.md`.

## Money: why `bignumber.js` (not JS `number` or native `BigInt`)

The starter requires money as **strings in JSON** and **`DECIMAL(36,18)` in Postgres**. All arithmetic goes through `bignumber.js` in `src/lib/money.ts`.

| Approach | Problem |
|---|---|
| JS `number` | Binary floating point — `0.1 + 0.2 ≠ 0.3`. Unacceptable for real money. |
| Native `BigInt` | Integers only — no clean decimal math for `"100.50"` and 18 fractional digits. |
| **`bignumber.js`** | Decimal arithmetic on strings; matches DB precision; starter convention. |

We never parse money with `parseFloat` or do `balance + amount` with numbers. Compare, add, multiply (turnover) via `dec()` → `formatMoney()` for storage.

---

## PSP amount mismatch → `409`, stay `pending`

If callback `amount` ≠ the original deposit amount, we **throw `409 amount_mismatch`** and do **not** credit the wallet or change funding status.

| Option | Why rejected |
|---|---|
| Credit callback amount | Invents a deposit size we did not create. |
| Credit original amount | Ignores PSP saying they paid a different amount — reconciliation risk. |
| Mark `failed` | Blocks a later correct callback (`invalid_transition`). |
| **Stay `pending`, return error** | **Chosen** — safe default; matching retry can still complete; ops can intervene. |

Unknown `pspRef` → `404`. Duplicate callbacks with the **same** terminal status → idempotent `200`.

**Funding state machine:** `pending → completed | failed` only. **`completed` and `failed` are terminal** — they never transition to each other or back to `pending`. A late `failed` after `completed` (or the reverse) → `409 invalid_transition`; balance and ledger unchanged.

---

## Schema (short)

- **`funding_txs`** — one table for deposits and withdrawals; state machine `pending → completed | failed` (`completed` / `failed` are terminal).
- **`wallet_txs`** — append-only ledger; signed amounts; `SUM(amount)` reconstructs balance.
- **`wallets`** — cached `balance`, `required_turnover`, `accrued_turnover` for fast reads inside locked transactions.
- **Partial unique index** on `wallet_txs (funding_tx_id, type)` — backup against double credit.

No separate deposit/withdrawal tables — same lifecycle, less duplication.

---

## Concurrency

`SELECT FOR UPDATE` inside one DB transaction per operation:

- PSP callback: lock `funding_txs` by `psp_ref`, then wallet.
- Wager / withdrawal: lock wallet only.

No Redis — Postgres row locks are enough for this scope; matches brief (“no heavy dependencies”).

`turnoverMultiplier: 0` is valid — adds `amount × 0` to required turnover (uses `??` not `||` so `0` is not treated as `1`).

---

## Withdrawals

- Block with `422` + `outstanding` when `accrued_turnover < required_turnover`.
- On success: debit immediately, ledger row, `funding_txs` withdrawal in `pending` (approval out of scope).

---

## With more time

Withdrawal approval, reconciliation job, member auth + PSP signature verification (`DESIGN-PSP.md`), raw callback audit storage.

---

## AI disclosure

Cursor was used to scaffold code, tests, and this document. Design choices above were reviewed and I can defend them in interview.
