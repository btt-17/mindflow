import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface VaultKeyring {
  activeVersion: string;
  keys: ReadonlyMap<string, Uint8Array>;
}

export interface CredentialIdentity {
  credentialId: string;
  ownerId: string;
  provider: string;
}

export interface EncryptedCredential {
  keyVersion: string;
  iv: Uint8Array;
  authTag: Uint8Array;
  ciphertext: Uint8Array;
}

export function clearVaultKeyring(keyring: VaultKeyring): void {
  for (const key of keyring.keys.values()) key.fill(0);
}

function keyFor(keyring: VaultKeyring, version: string): Uint8Array {
  const key = keyring.keys.get(version);
  if (key?.byteLength !== 32) throw new Error("VAULT_KEY_UNAVAILABLE");
  return key;
}

function aad({ credentialId, ownerId, provider }: CredentialIdentity, version: string): Buffer {
  return Buffer.from(JSON.stringify(["mindflow:credential", credentialId, ownerId, provider, version]));
}

export function encryptCredential(
  plaintext: Uint8Array, identity: CredentialIdentity, keyring: VaultKeyring,
): EncryptedCredential {
  const keyVersion = keyring.activeVersion;
  const key = keyFor(keyring, keyVersion);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(aad(identity, keyVersion));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { keyVersion, iv, authTag: cipher.getAuthTag(), ciphertext };
}

/** The caller owns the returned plaintext and clears it after use. */
export function decryptCredential(
  encrypted: EncryptedCredential, identity: CredentialIdentity, keyring: VaultKeyring,
): Buffer {
  const { keyVersion, iv, authTag, ciphertext } = encrypted;
  const key = keyFor(keyring, keyVersion);
  let partial: Buffer | undefined;
  let final: Buffer | undefined;
  try {
    if (iv.byteLength !== 12 || authTag.byteLength !== 16) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAAD(aad(identity, keyVersion));
    decipher.setAuthTag(authTag);
    partial = decipher.update(ciphertext);
    final = decipher.final();
    return Buffer.concat([partial, final]);
  } catch {
    throw new Error("VAULT_AUTH_FAILED");
  } finally {
    partial?.fill(0);
    final?.fill(0);
  }
}
