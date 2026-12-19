# Lightning hold invoices

A hold invoice is an incoming Lightning payment that your server can settle
or cancel. A swap provider can use one in its own protocol. Creating a hold
does not initiate a Voltage swap. [Voltage Swaps](specialized-flows.md) uses
`flow_preference` to select funding for a send. Omit it for holds.

Use the Payments API from your server. Hosted Checkout does
not support hold creation. Never route this flow through the widget or send a
preimage to browser code. See `PaymentRequest`, `Bolt11HoldReadPayment`,
`SettlePaymentRequest` and `CancelPaymentRequest` in [OpenAPI](openapi.json).

## Verify availability and scope

The staging contract on 2026-12-18 includes these operations. The production
contract did not advertise them on that date. Verify the target service,
environment, network, wallet and permissions before submitting. The bundled
curl helper and example client target production. Do not send staging requests
to them. A CLI profile selects scope and credentials. Also select the intended
API host using the installed CLI's instructions.

On deployments with `hold_invoice_settings`, eligible wallets allow creation
by default. For `feature_flag_disabled`, check the wallet and credit line
preferences and any organization restriction. Both `enabled` and
`parent_enabled` must be true. Never change access just to retry a payment.
On older deployments, ask Voltage to check the credit line's administrator setting.
Existing holds can still be resolved when creation is disabled.

Use `get_hold_invoice_settings` to read a preference for `scope=wallet` or
`scope=line_of_credit` and its UUID in `resource_id`. If explicitly authorized,
use `set_hold_invoice_preference` with `{"enabled":false}` to opt out or
`{"enabled":true}` to restore inheritance. Both operations take the
organization and environment IDs.

## Wallet capacity

A wallet defaults to 1,000 active holds. Unpaid invoices reserve capacity
too. Paid holds can use multiple HTLC slots, and channels can fill up
before the reservation limit is reached. Use `get_wallet_policies` with organization
and wallet IDs. Find `type=max_active_hold_invoices` in `policies` and read
`data.limit`. No entry means the default applies.

Only with authorization, use `update_wallet_policies` with a partial body like
`{"max_active_hold_invoices":50000}`. Use a positive 32-bit unsigned integer
or `null` to remove the override.
Omission preserves it. Never replay a full GET response as the PATCH body.
After HTTP 202, poll the read with bounded backoff to confirm. Lowering the
limit leaves existing holds in place. Read and Write permissions apply to
reads and changes respectively.

## Create and read

Persist the payment UUID with your transaction. Use the agreed 32-byte
SHA-256 payment hash, encoded as 64 hex digits. You can create the invoice
before learning the corresponding preimage. If your server originates the
secret, generate 32 cryptographically random bytes,
store them securely and hash the raw bytes. Never ask for a preimage in chat.

Submit `create_payment` to
`POST /v1/organizations/{organization_id}/environments/{environment_id}/payments`.
Replace all IDs and the example hash. This requests 100 sats for two hours.
On staging, `expiration` accepts 1–7200 whole seconds from issuance. The
default is 600 seconds. Quotes and HTLC safety deadlines can shorten the
available time. Check `data.expires_at`. No duration guarantees a Bitcoin
confirmation count. A provider must independently verify its on-chain leg.

```json
{
  "id": "11ca843c-bdaa-44b6-965a-39ac550fcef7",
  "wallet_id": "7a68a525-9d11-4c1e-a3dd-1c2bf1378ba2",
  "payment_kind": "bolt11hold",
  "payment_hash": "046da83abc69295e3e71892cb9ad84212841019cb18d8298fb827581787ebbc5",
  "amount": {"currency": "btc", "amount": 100000},
  "expiration": 7200
}
```

Use a positive fixed amount in BTC millisatoshis or USD cents. USD lines
require a fresh matching market quote in `quote_id`, even for BTC input.
The issued Lightning amount is always in millisatoshis. Optional `metadata`
maps strings to strings. Omit `description`, top-level `currency`, legacy
amount fields and any plaintext preimage. Holds cannot use `check_payment`.

An empty 202 queues creation. Poll `get_payment` at `GET …/payments/{payment_id}`
with bounded backoff. Reconcile transient projection delays with the same ID.
Check the wallet, `type: bolt11hold`, `data.payment_hash`, `data.amount_msats`
and `data.expires_at` before sharing `data.payment_request`. Retain
`data.settlement_key` from the authenticated response. Never substitute a
key supplied by a swap counterparty.

**Invoice readiness does not prove that an HTLC is locked.** The public
status list has no distinct held state. Do not release the other leg of a
swap based on `receiving`, a generated invoice or HTTP 202. Require the
provider's verified swap condition and sufficient time before expiry.

## Resolve once

Persist a fresh non-nil operation UUID for the authorized action. Use the
same organization, environment, wallet and payment as creation.

- To settle when the agreed condition is met, verify the 32-byte preimage against the
  hash. Use [sealHold](../assets/hold-settlement.ts) server-side with the original
  scope, authenticated payment, operation UUID and private preimage buffer.
  Send its `{operation_id, payload}` result to `settle_payment` at
  `POST …/payments/{payment_id}/settle`. The payload is encrypted. Keep it
  and the preimage out of logs, command arguments and source control.
- To cancel, send only `{"operation_id":"<non-nil UUID>"}` to `cancel_payment`
  at `POST …/payments/{payment_id}/cancel`. No preimage is needed.

Each operation returns 202 on acceptance. Read the payment again for a
terminal state. Only `completed` confirms settlement. Investigate `failed`
and `expired` using the payment details. On timeout, retain the operation
ID and reconcile the payment. Never blindly repeat a write or submit the
opposite action to resolve an uncertain outcome.

The helper uses the issued RSA-3072 SPKI key and compact JWE v1. Its
protected header binds `kid`, `ver: 1` and
`typ: application/vnd.voltage.hold-settlement+jwe`. It uses
`RSA-OAEP-256` and `A256GCM` as described in
[RFC 7516](https://www.rfc-editor.org/rfc/rfc7516.html#section-5.1) and
[RFC 7518](https://www.rfc-editor.org/rfc/rfc7518.html#section-4.3).
The encrypted claims bind the organization, environment, wallet, payment,
operation ID, `operation: settle`, hash, key ID, signed invoice expiry
(`operation_expires_at` in Unix seconds) and hex preimage.

## CLI

Check [CLI support](cli.md) before using these commands. These examples
preview changes with `VOLTAGE_EXECUTE` unset. Use a trusted API base URL
matching the deployment and credentials. Only add `--execute` to an
authorized write. Choose one resolution.

```sh
voltage payments receive --org ORG_ID --env ENV_ID --wallet WALLET_ID \
  --id PAYMENT_ID --currency btc --kind bolt11hold --payment-hash PAYMENT_HASH \
  --amount 100 --unit sats --expiration 600 --wait ready
voltage payments get PAYMENT_ID --org ORG_ID --env ENV_ID --json
voltage payments settle PAYMENT_ID --org ORG_ID --env ENV_ID --data @settle.json
voltage payments cancel PAYMENT_ID --org ORG_ID --env ENV_ID --data @cancel.json
```

The CLI expects an already encrypted settlement request. Use `--data -` for
a private pipe. A settlement operation is separate from the payment create
journal. Persist its ID in your own records.
