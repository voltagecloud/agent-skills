# Lightning hold invoices

A hold invoice is an incoming Lightning payment that your server can settle
or cancel. A swap provider can use one in its own protocol. Creating a hold
does not initiate a Voltage swap. [Voltage Swaps](specialized-flows.md) uses
`flow_preference` to select funding for a send. Omit it for holds.

Use the Payments API from your server. Hosted Checkout does
not support hold creation. Never route this flow through the widget or send a
preimage to browser code. See `PaymentRequest`, `Bolt11HoldReadPayment`,
`SettlePaymentRequest` and the bodyless `cancel_payment` operation in [OpenAPI](openapi.json).

## Verify availability and scope

The [production contract](sources.json) includes hold invoices as of
2026-12-22. Verify the target service, environment, network, wallet and
permissions before submitting. For customer-managed nodes, check the
[issuer permissions](https://docs.voltage.cloud/hold-invoices) before accepting payments.
The bundled curl helper and example client target production. Do not send staging requests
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

## Lightning-to-on-chain Bitcoin swap

Use this same flow with the API or the [CLI](cli.md). Public docs:
[Lightning hold invoices](https://docs.voltage.cloud/hold-invoices).

1. **Create** with the hash only (below). Use the swap protocol’s agreed payment hash.
2. **Share** `data.payment_request` once `get_payment` returns it with status
   `receiving` and the terms match your records. The payer pays the Lightning invoice.
3. **Detect.** A verified webhook with `type=receive` and `detail.event=detected`
   is only a prompt. Make an authenticated `GET …/payments/{payment_id}` with
   bounded polling until `status` is `accepted` (funds held, zero credit). There
   is no `accepted` webhook and no ordering guarantee between events. Check the
   returned status **and** `data.expires_at`: a wait can also end on `completed`,
   `failed` or `expired`. Never settle one of those.
4. **Monitor independently.** The provider tracks its conditional Bitcoin
   transaction and any claim/refund timelock. Voltage does not check
   confirmations or perform this swap.
   - Settle only when the swap conditions are met, the matching preimage is
     available and enough time remains. Send `POST …/payments/{payment_id}/settle` with `{id, payload}`
     (a fresh UUID and the compact JWE).
   - If unsafe to proceed, follow the protocol’s abort/refund rules. Cancel
     Lightning only when safe. It cannot undo an on-chain payment.
     Send `POST …/payments/{payment_id}/cancel` with no body.
5. **Confirm.** HTTP 202 only queues the command. Only `completed`, from a
   `receive` webhook or a read, confirms settlement and credit. Confirm a
   cancellation separately by reading the payment: it ends `failed` with zero
   credit, so check its details to tell cancellation from another failure.

## Create and read

Persist the payment UUID with your transaction. Use the agreed 32-byte
SHA-256 payment hash, encoded as 64 hex digits. You can create the invoice
before learning the corresponding preimage. If your server originates the
secret, generate 32 cryptographically random bytes,
store them securely and hash the raw bytes. Never ask for a preimage in chat.

Submit `create_payment` to
`POST /v1/organizations/{organization_id}/environments/{environment_id}/payments`.
Replace all IDs and the example hash. This requests 100 sats for two hours.
`expiration` defaults to 600 seconds (minimum 1, maximum 7,200
whole seconds from issuance). Acceptance never resets the clock. Leave a
settlement margin before `data.expires_at` or any earlier quote or HTLC
safety deadline. For a first settlement with CLI v0.3.0, leave more than 60
seconds before signed expiry. Even two hours cannot guarantee a Bitcoin confirmation.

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

**Invoice readiness does not prove that an HTLC is locked.** `receiving` means
the invoice exists and is waiting for the payer. `accepted` is the nonterminal
state in which the payer's funds are held and the wallet has no credit
(`data.receipts` is empty). Do not release the other leg of a swap based on
`receiving`, a generated invoice, a `detected` event or HTTP 202. Require
`accepted`, the provider's verified swap condition and sufficient time before
expiry. A regular `bolt11` receive can skip `accepted`. Older deployments that
only report `receiving` cannot confirm acceptance.

## Resolve once

Persist a fresh non-nil settlement UUID for an authorized settle. Use the same
organization, environment, wallet and payment as creation. Choose one action.

- To settle when the agreed condition is met, read the payment and require
  `accepted`. Verify the 32-byte preimage against the hash. Use
  [sealHold](../assets/hold-settlement.ts) server-side with the original scope,
  the authenticated `accepted` payment, the settlement UUID and the private
  preimage buffer. It returns `{id, payload}`. Send that to `settle_payment` at
  `POST …/payments/{payment_id}/settle`. The outer `id` and the encrypted
  `operation_id` are the same UUID. The payload is encrypted. Keep it and the
  preimage out of logs, command arguments and source control.
- To cancel, send `POST …/payments/{payment_id}/cancel` to `cancel_payment` with
  no body and no `Content-Type`. No preimage and no operation UUID. The
  `request.py` helper rejects any cancel body.

Each command returns 202 on acceptance. Read the payment again until it is
terminal. Only `completed` confirms settlement and credit (the receipt is in
`data.receipts`). A canceled hold appears as `failed`; investigate `failed` and
`expired` using the payment details. On timeout, read the payment first. To retry
settlement while it is still `accepted`, resend the exact retained `{id, payload}`
body: encrypting again can change the ciphertext and conflict. To retry a
cancellation, repeat the bodyless POST. Never submit the opposite action to
resolve an uncertain outcome.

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

Use [Voltage CLI v0.3.0](https://github.com/voltagecloud/voltage-cli/releases/tag/v0.3.0)
or later on Linux, macOS or WSL. Check `voltage payments settle --help` for
`--preimage-file`. See [installation](cli.md#discover-and-install) and the
[CLI walkthrough](https://docs.voltage.cloud/hold-receives-cli).
A staging profile alone does not switch API hosts: check
the endpoint, network and account (`voltage context`, `voltage auth status`)
before any write. Changes preview only with `VOLTAGE_EXECUTE=0` set and `--execute` omitted. **Executable
examples below carry `--execute`: run one only when the user has authorized that
exact write.** Replace uppercase placeholders.

The CLI demo generates a local preimage. For a swap, skip
`generate-preimage` and replace
`--preimage-file hold.preimage` on **receive** with `--payment-hash AGREED_HASH`.
You may learn the preimage later. For settlement, point `--preimage-file`
at a private file containing that verified matching preimage.

Preview mode: `VOLTAGE_EXECUTE=1` (or `true`) makes a command write even without
`--execute`. To preview, run with `VOLTAGE_EXECUTE=0` set explicitly **and**
`--execute` omitted, for example `VOLTAGE_EXECUTE=0 voltage payments cancel PAYMENT_ID`.

```sh
# Executable (new private file, offline, prints only the hash)
voltage payments generate-preimage --output-file hold.preimage --execute
# Executable: create the invoice from the file's hash
voltage payments receive --wallet WALLET_ID --currency btc --kind bolt11hold \
  --preimage-file hold.preimage --amount 1000 --unit sats --wait ready --execute
# Share data.payment_request with the payer. After verified receive/detected:
# Read-only: wait until funds are held
voltage payments get PAYMENT_ID --wait accepted
```

Check the wait result before choosing: the returned `status` must be `accepted`
and `data.expires_at` still in the future. The wait also ends on `completed`,
`failed` or `expired`; then do not settle or cancel. Choose at most one action.
HTTP 202 only queues it. Verify `completed` for credit or check `failed`
details for cancellation with zero credit.

Settle only with authorization, verified swap conditions, a matching preimage
and enough time left. No `--data`: the CLI builds `{id, payload}`.

```sh
voltage payments settle PAYMENT_ID --preimage-file hold.preimage --execute
voltage payments get PAYMENT_ID --wait completed
```

If the swap cannot safely proceed, follow its abort/refund rules. Cancel
Lightning only when safe and authorized (no body). Cancellation cannot
undo an on-chain payment.

```sh
voltage payments cancel PAYMENT_ID --execute
voltage payments get PAYMENT_ID
```

Use one private file per invoice. The CLI hashes the decoded 32 bytes (not the
hex text) locally and never prints the preimage; do not `cat` it or pass its
contents as an argument. The CLI keeps the exact settlement request under its private
configuration directory and resends the identical body if you run `settle`
again while the payment is still `accepted`. Persist the payment UUID with your
own records.
