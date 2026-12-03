import { z } from 'zod';
import { base64ToUint8, uint8ToBase64 } from '../processing/png';

export const VAULT_PBKDF2_DEFAULT_ITERATIONS = 250_000;
const VAULT_CANARY_PLAINTEXT = 'nibgrid-vault-canary-v1';

export const EncryptedSecretEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal('AES-GCM'),
  kdf: z.literal('PBKDF2-SHA256'),
  iterations: z.number().int().min(100_000),
  saltB64: z.string().min(1),
  ivB64: z.string().min(1),
  ciphertextB64: z.string().min(1),
});
export type EncryptedSecretEnvelope = z.infer<typeof EncryptedSecretEnvelopeSchema>;

export const VaultMetaRecordSchema = z.object({
  id: z.literal('primary'),
  version: z.literal(1),
  kdf: z.literal('PBKDF2-SHA256'),
  iterations: z.number().int().min(100_000),
  saltB64: z.string().min(1),
  verifier: EncryptedSecretEnvelopeSchema,
  updatedAt: z.string().min(1),
});
export type VaultMetaRecord = z.infer<typeof VaultMetaRecordSchema>;

export type VaultCryptoErrorCode =
  | 'WRONG_PASSPHRASE'
  | 'VAULT_LOCKED'
  | 'WEAK_PASSPHRASE'
  | 'INVALID_ENVELOPE'
  | 'CRYPTO_UNAVAILABLE';

export class VaultCryptoError extends Error {
  readonly code: VaultCryptoErrorCode;

  constructor(code: VaultCryptoErrorCode, message: string) {
    super(message);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new VaultCryptoError(
      'CRYPTO_UNAVAILABLE',
      'WebCrypto SubtleCrypto is unavailable in this environment.',
    );
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Derives an AES-256-GCM key from a user passphrase using PBKDF2-SHA256.
 */
export async function deriveVaultKey(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations = VAULT_PBKDF2_DEFAULT_ITERATIONS,
): Promise<CryptoKey> {
  if (passphrase.length < 4) {
    throw new VaultCryptoError('WEAK_PASSPHRASE', 'Passphrase must be at least 4 characters long.');
  }
  if (!Number.isInteger(iterations) || iterations < 100_000) {
    throw new VaultCryptoError(
      'INVALID_ENVELOPE',
      'PBKDF2 iteration count must be at least 100,000.',
    );
  }

  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts a plaintext API key using an active AES-GCM CryptoKey and a fresh 96-bit IV.
 */
export async function encryptSecretWithKey(
  plaintext: string,
  key: CryptoKey,
  saltB64: string,
  iterations: number,
): Promise<EncryptedSecretEnvelope> {
  const subtle = getSubtleCrypto();
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);

  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded),
  );

  return EncryptedSecretEnvelopeSchema.parse({
    v: 1,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltB64,
    ivB64: uint8ToBase64(iv),
    ciphertextB64: uint8ToBase64(new Uint8Array(encryptedBuf)),
  });
}

/**
 * Decrypts an `EncryptedSecretEnvelope` with the derived AES-GCM key.
 */
export async function decryptSecretWithKey(
  envelope: EncryptedSecretEnvelope,
  key: CryptoKey,
): Promise<string> {
  const parsed = EncryptedSecretEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Malformed encrypted secret envelope.');
  }

  const subtle = getSubtleCrypto();
  const iv = base64ToUint8(parsed.data.ivB64);
  const ciphertext = base64ToUint8(parsed.data.ciphertextB64);

  try {
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new VaultCryptoError(
      'WRONG_PASSPHRASE',
      'Incorrect Vault passphrase or corrupted encrypted secret.',
    );
  }
}

/**
 * Initializes vault encryption metadata with a random 128-bit salt and encrypted canary verifier.
 */
export async function createVaultMetaRecord(
  passphrase: string,
  iterations = VAULT_PBKDF2_DEFAULT_ITERATIONS,
): Promise<{ meta: VaultMetaRecord; key: CryptoKey }> {
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const saltB64 = uint8ToBase64(saltBytes);
  const key = await deriveVaultKey(passphrase, saltBytes, iterations);
  const verifier = await encryptSecretWithKey(VAULT_CANARY_PLAINTEXT, key, saltB64, iterations);

  const meta = VaultMetaRecordSchema.parse({
    id: 'primary',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltB64,
    verifier,
    updatedAt: new Date().toISOString(),
  });

  return { meta, key };
}

/**
 * Derives and verifies the AES-GCM key for an encrypted Provider Vault.
 */
export async function unlockVaultKey(
  passphrase: string,
  meta: VaultMetaRecord,
): Promise<CryptoKey> {
  const parsed = VaultMetaRecordSchema.safeParse(meta);
  if (!parsed.success) {
    throw new VaultCryptoError('INVALID_ENVELOPE', 'Corrupted Vault metadata record.');
  }
  const saltBytes = base64ToUint8(parsed.data.saltB64);
  let key: CryptoKey;
  try {
    key = await deriveVaultKey(passphrase, saltBytes, parsed.data.iterations);
  } catch (err) {
    if (err instanceof VaultCryptoError && err.code === 'WEAK_PASSPHRASE') {
      throw new VaultCryptoError('WRONG_PASSPHRASE', 'Incorrect Vault passphrase.');
    }
    throw err;
  }

  const canary = await decryptSecretWithKey(parsed.data.verifier, key);
  if (canary !== VAULT_CANARY_PLAINTEXT) {
    throw new VaultCryptoError('WRONG_PASSPHRASE', 'Incorrect Vault passphrase.');
  }
  return key;
}
