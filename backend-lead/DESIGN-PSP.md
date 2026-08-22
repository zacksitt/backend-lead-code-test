# DESIGN-PSP.md — integrating the 50th PSP

**Goal:** a junior engineer adds a new payment provider in **one day** without touching wallet, ledger, or turnover code.

---

## Principle: verify → normalize → apply (once)

Today `POST /psp/callbacks` is a single mock provider. In production, split into three layers:

```
HTTP request
    │
    ▼
┌─────────────────┐
│ 1. VERIFY       │  PSP-specific: signature, mTLS, IP allowlist
│    (adapter)    │
└────────┬────────┘
         ▼
┌─────────────────┐
│ 2. NORMALIZE    │  PSP-specific: JSON shape, status words, minor units
│    (adapter)    │
└────────┬────────┘
         ▼
┌─────────────────┐
│ 3. APPLY        │  Generic: existing handlePspCallback logic
│    (platform)   │  (lock funding row → ledger → turnover → state machine)
└─────────────────┘
```

**Rule:** layer 3 never imports a PSP SDK or parses provider JSON. Juniors only write layers 1–2.

---



## Adapter interface

One file per provider implementing:

```typescript
interface PspAdapter {
  readonly providerId: string; // e.g. "checkout", "adyen"

  /** Throws UnauthorizedError if signature/timestamp invalid. Uses raw bytes, not re-serialized JSON. */
  verify(req: { headers: Record<string, string>; rawBody: Buffer }): void;

  /** Maps provider payload → platform event. No DB access. */
  parse(req: { rawBody: Buffer }): NormalizedPspEvent;
}

type NormalizedPspEvent = {
  providerId: string;
  pspRef: string;           // our funding_txs.psp_ref
  providerEventId: string;  // their delivery / event id (idempotency)
  status: 'completed' | 'failed' | 'ignored';
  amount: string;             // major units, 18dp string — matches funding_txs.amount
  occurredAt: string;         // ISO-8601, audit only
};
```

- `ignored` — provider sent `pending` / `processing` / duplicate in-flight noise. Return HTTP 200, no state change.
- `completed` **/** `failed` — feed into existing `handlePspCallback`-style apply function (amount check, row locks, ledger).

Registry at startup:

```typescript
const adapters = new Map<string, PspAdapter>();
// adapters.set('checkout', new CheckoutAdapter(config.checkout));
```

Route: `POST /psp/:providerId/callbacks` — lookup adapter, run pipeline.

---



## Where things live


| Concern                 | Location                      | Owner                           |
| ----------------------- | ----------------------------- | ------------------------------- |
| Signature verification  | Adapter `verify()`            | Junior + senior review          |
| Status / amount mapping | Adapter `parse()` + config    | Junior                          |
| Retry idempotency       | Platform (before apply)       | Platform team                   |
| Money movement          | `pspService` / `walletLedger` | Platform team — **do not fork** |




### Verification stays in the adapter

Schemes differ (HMAC header, RSA, mTLS, query secret). A shared `verifyHmacSha256(rawBody, header, secret)` helper is fine; a single `verify()` implementation for all PSPs is not.

Capture **raw body** in Express middleware (`express.raw` or `verify` callback) before JSON parse — signatures are over bytes.

### Normalization stays in the adapter

Quirks handled here:

- Amount in **minor units** (cents) → divide by `10^scale` → `"100.50"`
- Status vocabulary → map via config (see below)
- Out-of-order events (`success` before `pending`) → emit `ignored` or ordered state if provider requires it

---

## Platform idempotency (generic)

Before apply, persist inbound events:

```sql
CREATE UNIQUE INDEX psp_events_provider_event_id
  ON psp_inbound_events (provider_id, provider_event_id);
```

Store `raw_body`, `normalized` JSON, `received_at`. Duplicate delivery → unique violation → return 200 without re-applying. This complements funding-row locks and the ledger unique index already in Part A.

---



## Testing without live PSPs in CI

**Do not call production or sandbox APIs in PR builds.**


| Layer    | Test type           | What                                                                       |
| -------- | ------------------- | -------------------------------------------------------------------------- |
| Adapter  | Fixture unit tests  | Frozen `rawBody` + headers → expected `NormalizedPspEvent`                 |
| Adapter  | Signature vectors   | Known secret + payload → accept/reject                                     |
| Platform | Contract tests      | Any normalized `completed` event → same tests as Part A (no double credit) |
| Optional | Nightly sandbox job | Hit provider test webhook simulator outside PR CI                          |


Fixture layout:

```
test/fixtures/psp/checkout/
  captured-completed.json      # body
  captured-completed.headers   # signature headers
  expected.normalized.json     # golden output
```

Junior adds fixtures from provider docs or a sanitized staging capture (secrets stripped). CI runs `npm test` — no network.

---



## One-day workflow for a junior

```mermaid
sequenceDiagram
  participant PSP
  participant Route as POST /psp/:id/callbacks
  participant Adapter
  participant Apply as handlePspCallback
  participant DB

  PSP->>Route: webhook (raw bytes)
  Route->>Adapter: verify(headers, rawBody)
  Adapter->>Adapter: parse(rawBody)
  Adapter->>Apply: NormalizedPspEvent
  Apply->>DB: lock funding → ledger → completed
  Apply-->>PSP: 200 OK
```



1. Read vendor webhook PDF / OpenAPI
2. Copy nearest existing adapter as template
3. Implement `verify` + `parse`, add YAML status map
4. Add fixture tests until green
5. Open PR — reviewers check signature logic + fixtures only

---



## What we deliberately avoid

- **Per-PSP forks of wallet logic** — incident risk
- **Shared mega-parser** with 50 `if (provider === …)` branches — unmaintainable
- **Live PSP in unit tests** — flaky CI
- **Trusting client JSON without verify** — hostile infrastructure (per brief)

---



## Link to Part A

The mock callback `{ pspRef, status, amount }` is already a normalized event. Part B wraps real PSPs around the same apply function Part A implements today — the money-correctness guarantees (row locks, ledger, state machine) stay unchanged.