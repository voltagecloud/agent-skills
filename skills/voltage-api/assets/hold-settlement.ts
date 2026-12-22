/** Server-side compact JWE v1 for a Voltage hold invoice. No network or persistence. */
import { constants, createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto';

type Hold = {
  id: string;
  wallet_id: string;
  type: 'bolt11hold';
  direction: 'receive';
  status: string;
  data: {
    payment_hash: string;
    expires_at: string;
    settlement_key: {
      key_id: string;
      key_spec: string;
      purpose: string;
      envelope_format: string;
      envelope_version: number;
      public_key: string;
    };
  };
};

function uuid(value: string): string {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
      || value === '00000000-0000-0000-0000-000000000000') throw new Error('Expected a non-nil UUID');
  return value.toLowerCase();
}

export function paymentHash(preimage: Buffer): string {
  if (!Buffer.isBuffer(preimage) || preimage.length !== 32) throw new Error('Expected a 32-byte preimage');
  return createHash('sha256').update(preimage).digest('hex');
}

/** Supply an authenticated get_payment result with status `accepted` (funds held), the original
 * scope and a persisted settlement UUID. Returns the exact settle_payment body {id, payload}.
 * The caller owns the preimage and should clear its working copy after use.
 */
export function sealHold(
  scope: { organization_id: string; environment_id: string; wallet_id: string; payment_id: string },
  payment: Hold, operationId: string, preimage: Buffer,
): { id: string; payload: string } {
  const payment_hash = paymentHash(preimage);
  if (payment.type !== 'bolt11hold' || payment.direction !== 'receive' || payment.status !== 'accepted'
      || uuid(payment.id) !== uuid(scope.payment_id) || uuid(payment.wallet_id) !== uuid(scope.wallet_id)
      || payment_hash !== payment.data.payment_hash.toLowerCase()) {
    throw new Error('Check the hold invoice, scope, state and hash');
  }
  const operation_expires_at = Math.floor(Date.parse(payment.data.expires_at) / 1000);
  if (!Number.isSafeInteger(operation_expires_at) || operation_expires_at <= Date.now() / 1000) {
    throw new Error('Missing, invalid or elapsed invoice expiry');
  }
  const key = payment.data.settlement_key;
  if (key?.purpose !== 'decryption' || key.key_spec !== 'rsa_3072_spki'
      || key.envelope_format !== 'jwe_compact_v1' || key.envelope_version !== 1) {
    throw new Error('Unsupported or missing hold settlement key');
  }
  const publicKey = createPublicKey({ key: Buffer.from(key.public_key, 'base64'), format: 'der', type: 'spki' });
  if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails?.modulusLength !== 3072) {
    throw new Error('Expected an RSA-3072 settlement key');
  }

  const operation_id = uuid(operationId);
  const key_id = uuid(key.key_id);
  const header = Buffer.from(JSON.stringify({
    alg: 'RSA-OAEP-256', enc: 'A256GCM', kid: key_id,
    typ: 'application/vnd.voltage.hold-settlement+jwe', ver: 1,
  })).toString('base64url');
  const claims = {
    organization_id: uuid(scope.organization_id), environment_id: uuid(scope.environment_id),
    wallet_id: uuid(scope.wallet_id), payment_id: uuid(scope.payment_id),
    operation: 'settle', operation_id, payment_hash, key_id, operation_expires_at,
  };
  // Encode the preimage directly into a writable buffer without creating a hex string.
  const prefix = Buffer.from(JSON.stringify(claims).slice(0, -1) + ',"preimage":"');
  const plaintext = Buffer.alloc(prefix.length + 64 + 2);
  const alphabet = Buffer.from('0123456789abcdef');
  const iv = randomBytes(12);
  const cek = randomBytes(32);
  try {
    prefix.copy(plaintext);
    let i = prefix.length;
    for (const byte of preimage) {
      plaintext[i++] = alphabet[byte >> 4];
      plaintext[i++] = alphabet[byte & 15];
    }
    plaintext.write('"}', i, 'ascii');
    const wrapped = publicEncrypt({
      key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
    }, cek);
    const cipher = createCipheriv('aes-256-gcm', cek, iv);
    cipher.setAAD(Buffer.from(header, 'ascii'));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const parts = [wrapped, iv, encrypted, cipher.getAuthTag()].map(b => b.toString('base64url'));
    // The outer id and the encrypted operation_id are the same UUID.
    return { id: operation_id, payload: [header, ...parts].join('.') };
  } finally {
    cek.fill(0);
    plaintext.fill(0);
  }
}
