# Voltage CLI

Verified on 2026-12-22 against [v0.3.0 and its release assets](https://github.com/voltagecloud/voltage-cli/releases/tag/v0.3.0), the
[release README](https://github.com/voltagecloud/voltage-cli/blob/v0.3.0/README.md), and the
[command reference](https://github.com/voltagecloud/voltage-cli/blob/v0.3.0/docs/commands.md).
The CLI is open source and publicly installable. Use it for supported operations
when available; retain the API contract for application code and exact payloads.

## Hold invoice support

[CLI v0.3.0](https://github.com/voltagecloud/voltage-cli/blob/v0.3.0/docs/guides/payments.md)
supports `payments generate-preimage`, `receive --kind bolt11hold`, `settle`,
`cancel` and `hold-settings`. Check `voltage --version` and look for
`--preimage-file` in `voltage payments settle --help`. Offer an upgrade for
older installations. Preimage files require Linux, macOS or WSL.
Use the [hold invoice guide](hold-invoices.md) for availability and the full flow.

In a Lightning-to-on-chain Bitcoin swap, share `data.payment_request` with
the payer. Once they pay, a verified `receive`/`detected` event prompts
authenticated GETs until `accepted` (funds held, no wallet credit).
The provider independently monitors its conditional Bitcoin transaction,
which may have its own claim/refund timelock. Voltage neither checks
confirmations nor performs this swap.

Expiry runs from issuance (default 600 seconds, maximum 7,200). Acceptance
never resets it. Leave a settlement margin before `data.expires_at` or any
earlier quote or HTLC safety deadline. The first CLI settlement attempt requires
more than 60 seconds before signed expiry. Two hours cannot guarantee confirmations.

Check `voltage context` first. A staging profile alone does not switch hosts.
Run an `--execute` example only with the user's authorization.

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

Use one private file per invoice. Never display the preimage or pass it as an argument.
`settle` refuses a hold that is not `accepted` and resends the identical retained
request when repeated.

Use `voltage payments hold-settings get` or `set`
with the resource UUID and `--scope wallet` or `--scope line_of_credit`.
For an authorized preference change, pass `--data @preference.json` containing
`{"enabled":false}` to opt out or `{"enabled":true}` to restore inheritance.
Use `wallets policies get` to check capacity. An authorized `wallets policies
update` takes a partial JSON file via `--data`. Preview first (`VOLTAGE_EXECUTE=0`, no `--execute`).
The [hold invoice guide](hold-invoices.md) covers expiry and capacity.

## Discover and install

Check `command -v voltage` (PowerShell: `Get-Command voltage`), then:

```sh
voltage --version
voltage --help
voltage payments receive --help
```

Check the installed command's help before relying on flags. When an operation is
unsupported, use the [direct API helper](configuration.md) with the contract.
Offer installation if useful; do not require it for API integration work.

Download the [v0.3.0 release assets](https://github.com/voltagecloud/voltage-cli/releases/tag/v0.3.0)
for the target OS and CPU. Use the archive, `SHA256SUMS` and
`SHA256SUMS.sigstore.json` from the same release.

| System | Archive |
| --- | --- |
| macOS Apple Silicon | [`voltage-v0.3.0-aarch64-apple-darwin.tar.gz`](https://github.com/voltagecloud/voltage-cli/releases/download/v0.3.0/voltage-v0.3.0-aarch64-apple-darwin.tar.gz) |
| macOS Intel | [`voltage-v0.3.0-x86_64-apple-darwin.tar.gz`](https://github.com/voltagecloud/voltage-cli/releases/download/v0.3.0/voltage-v0.3.0-x86_64-apple-darwin.tar.gz) |
| Linux ARM64 | [`voltage-v0.3.0-aarch64-unknown-linux-gnu.tar.gz`](https://github.com/voltagecloud/voltage-cli/releases/download/v0.3.0/voltage-v0.3.0-aarch64-unknown-linux-gnu.tar.gz) |
| Linux x86-64 | [`voltage-v0.3.0-x86_64-unknown-linux-gnu.tar.gz`](https://github.com/voltagecloud/voltage-cli/releases/download/v0.3.0/voltage-v0.3.0-x86_64-unknown-linux-gnu.tar.gz) |
| Windows x86-64 | [`voltage-v0.3.0-x86_64-pc-windows-msvc.zip`](https://github.com/voltagecloud/voltage-cli/releases/download/v0.3.0/voltage-v0.3.0-x86_64-pc-windows-msvc.zip) |

Follow the [tagged verification guide](https://github.com/voltagecloud/voltage-cli/blob/v0.3.0/docs/guides/install.md#verify-a-download).
Verify the archive's GitHub attestation and the Sigstore signature on
`SHA256SUMS`. Compare the archive's SHA-256 with its signed entry before
extraction. Stop on any mismatch.

Extract the `.tar.gz` (Windows: `.zip`) and put the contained `voltage` executable
(`voltage.exe` on Windows) in a user-owned directory on `PATH`. On Unix, for
example, copy the extracted binary into `~/.local/bin`, ensure it is executable,
and add that directory to the current shell's `PATH` if absent. Verify with
`voltage --version`. Avoid overwriting an existing installation without checking
how it is managed. The release also includes the Homebrew formula `voltage.rb`.

For a source build with Rust installed, use the selected release tag:

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/voltagecloud/voltage-cli.git
cd voltage-cli
cargo install --path . --locked
# Ensure Cargo's bin directory (normally ~/.cargo/bin) is on PATH.
voltage --version
```

The repository pins its Rust toolchain. For a newer release, verify that release's
instructions and assets rather than substituting undocumented package-manager commands.

## Authenticate and select scope

For a human-operated account, browser login uses the user's existing permissions
and MFA. It requires the user to finish browser approval:

```sh
voltage login
voltage auth status --json
voltage organizations list --json
voltage environments list --org ORG_ID --json
voltage profiles create work --org ORG_ID --env ENV_ID --account ACCOUNT
```

Replace uppercase placeholders with resolved IDs and the saved account name
(default: the login email). Use `login --no-browser` on remote machines. Organization
and environment discovery require browser login, not an environment API key.

For automation, import an environment key through hidden interactive input or
secure stdin, never a literal secret in command text:

```sh
voltage auth import-key --account ci --org ORG_ID --env ENV_ID
# Or pipe the user's configured secret-manager output into:
# voltage auth import-key --stdin --account ci --org ORG_ID --env ENV_ID
voltage profiles create automation --org ORG_ID --env ENV_ID --account ci
```

Credentials use the OS credential store. Headless Linux without an unlocked Secret
Service can use `--credential-store file` on login/import; this stores credentials
in an owner-only file. Config defaults to `$XDG_CONFIG_HOME/voltage` or
`~/.config/voltage`, overridable by `VOLTAGE_CONFIG_DIR` or `--config-dir`.
The CLI does not read the helper's `~/.voltage/.env`; do not source that file or
assume credentials are shared.

- A profile selects organization, environment, and credential; it ignores
  `VOLTAGE_API_KEY` and the organization/environment/wallet environment variables.
- Without a profile, scope flags override `VOLTAGE_ORGANIZATION_ID`,
  `VOLTAGE_ENVIRONMENT_ID`, and `VOLTAGE_WALLET_ID`.
- An already securely supplied `VOLTAGE_API_KEY` is used only without `--profile`
  or `--account`. Imported keys reject mismatching organization/environment scope.
- Explicit scope flags override profile scope for one command; profiles are not
  permission boundaries. Reuse the intended profile and verify wallet scope/network.
- Pass `--env` only where the command supports it. Organization-wide commands
  describe that scope in help. Do not change saved defaults for a one-off request.

## Operate with compact, structured output

Use explicit `--json` for agent execution. Resolve placeholders from the user's
configuration; never select an arbitrary wallet. These examples assume the `work`
profile identifies the intended account and environment. The receive example
creates an invoice. Run it only for an authorized request.

```sh
voltage wallets list --profile work --json
voltage wallets get WALLET_ID --profile work --json
voltage payments list --profile work --statuses completed --limit 10 --json
voltage payments receive --profile work --wallet WALLET_ID \
  --currency btc --kind bolt11 --amount 150 --unit sats --wait ready --execute --json
voltage payments get PAYMENT_ID --profile work --wait completed --timeout 120 --json
```

Inspect wallet balance fields with their currency/base units and distinguish
available, total, and credit limits. Use filters and bounded lists for focused
questions. Use `--all` only when a complete paginated result is needed; JSON puts
pages in `data.pages`, while `--output ndjson` streams an envelope per page.
`--timeout` bounds requests, pagination, and waits (default 60 seconds).

For an already authorized BTC invoice payment with understood fees:

```sh
voltage payments send --profile work --wallet WALLET_ID --currency btc \
  --invoice BOLT11_INVOICE --max-fee 10 --fee-unit sats --execute --json
```

The example fee ceiling is illustrative: use the user's agreed limit. It covers
network/provider fees. Processing fees are additional. `--execute` submits
the change immediately without a confirmation prompt.
Friendly amounts use explicit units (`msats`, `sats`, `btc`, `cents`, `usd`) and
exact conversion. USD payment flows require an appropriate `--quote`; follow
[specialized flows](specialized-flows.md). Public `voltage price` and
`voltage convert 10 usd --to btc` need no credentials, but price conversion is
not a payment quote authorizing a USD payment.

Commands that advertise raw JSON in help accept `--data @request.json` or
`--data -` from stdin; do not combine it with friendly body flags. Inspect the
contract and serialize integer base units; the CLI passes the payload through
and rejects IDs conflicting with selected scope. Use command-specific help for
quotes, credit lines, bills, webhooks, treasury, and checkout rather than guessing
command names or assuming all API features are provisioned.

## Outcomes, retries, and secrets

JSON uses `http_status`, `data`, and optional `resource_id`/`outcome`, for example:

```json
{"http_status":202,"data":null,"resource_id":"PAYMENT_ID","outcome":"accepted"}
```

This differs from the direct helper's `body` envelope. `accepted` and exit 0 do not
mean paid. `--wait ready` waits for an invoice/address; `--wait accepted` waits
for held funds (nonterminal, zero credit). `--wait completed` waits
for settlement. Report the observed business state and retain the payment ID.

Friendly payment commands generate a UUIDv4 unless supplied with `--id`. Raw
payment and treasury submissions through `--data` require an explicit `id` in
the JSON: generate it once and retain it for reconciliation. Treasury creation
has no `--id` flag in v0.3.0. For both friendly and raw submissions, the CLI
journals the ID, scope, operation, and request hash before submission and rejects
reuse with a different request. After a dropped submission connection it performs one short
read, without resubmitting. Reconcile with `payments get PAYMENT_ID` in the original
scope before considering another write; switching to the API helper is not a
reason to create a replacement payment.

| Exit | Meaning and response |
|---|---|
| 0 | Successful request or accepted submission; inspect business outcome |
| 1 | API rejection or failed payment; inspect reported error/state |
| 2 | Invalid invocation/configuration; inspect help and scope |
| 3 | Authentication/authorization failure; check selected credential and permissions |
| 4 | Transport failure or unknown submission; reconcile writes by existing ID |
| 5 | Wait/pagination deadline; retain ID or recognize incomplete results |
| 6 | Preview only. No change was submitted. Check authorization before executing. |
| 130 | Interrupted; a submitted payment is not canceled |

Diagnostics and prompts go to stderr. Normal output redacts known secrets, but
arbitrary metadata can still be sensitive. Webhook creation/key rotation, checkout
session creation, and stream-token operations require secret-output handling:
use `--output-file PATH` to a new private file and transfer secrets to the user's
secret storage without printing them. Avoid `--show-secrets` in agent transcripts.

Checkout browser operations use separate session/stream tokens, never account
credentials: `VOLTAGE_CHECKOUT_TOKEN`, `VOLTAGE_STREAM_TOKEN`, or private
`--token-file PATH`/stdin. Supply `--origin` when required. See [checkout](checkout.md)
for fulfillment rules; checkout events alone do not establish payment settlement.
