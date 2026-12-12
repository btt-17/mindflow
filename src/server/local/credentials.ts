import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  credentialLabel, credentialMetadata, credentialProvider, credentialTestResult,
  type CredentialRepository, type CredentialTestResult,
  type CredentialUse, type NewCredential,
} from "../../domain/credentials";
import { clearVaultKeyring, decryptCredential, encryptCredential } from "../vault";
import { readLocalOwner } from "./database.mjs";
import { loadLocalVaultKeyring } from "./vault-keyring.mjs";

const metadataColumns = `id, provider, label, masked_suffix AS maskedSuffix, created_at AS createdAt,
  last_test_at AS lastTestAt, test_status AS testStatus`;
const encryptedRow = z.object({
  provider: credentialProvider, generation: z.int().positive(), keyVersion: z.string(),
  ciphertext: z.instanceof(Uint8Array), iv: z.instanceof(Uint8Array), authTag: z.instanceof(Uint8Array),
});

function maskedSuffix(secret: Uint8Array, label: string): string {
  if (!(secret instanceof Uint8Array) || secret.length < 8 || secret.length > 4096 ||
      secret.some((byte) => byte < 33 || byte > 126)) {
    throw new Error("VAULT_INVALID_CREDENTIAL");
  }
  const labelBytes = Buffer.from(label);
  const containsSecret = labelBytes.includes(Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength));
  labelBytes.fill(0);
  if (containsSecret) throw new Error("VAULT_INVALID_CREDENTIAL");
  return String.fromCharCode(...secret.subarray(-4));
}

export class LocalCredentialRepository implements CredentialRepository {
  private readonly ownerId: string;

  constructor(
    private readonly database: DatabaseSync,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {
    this.ownerId = readLocalOwner(database);
  }

  async list() {
    return this.database.prepare(`
      SELECT ${metadataColumns} FROM provider_credentials WHERE owner_id = ? ORDER BY created_at, id
    `).all(this.ownerId).map((row) => credentialMetadata.parse(row));
  }

  async add({ label, provider, secret }: NewCredential) {
    const parsedLabel = credentialLabel.safeParse(label);
    if (!parsedLabel.success || !credentialProvider.safeParse(provider).success) {
      throw new Error("VAULT_INVALID_CREDENTIAL");
    }
    const suffix = maskedSuffix(secret, parsedLabel.data);
    const id = randomUUID();
    return this.transaction(() => {
      const existing = this.database.prepare("SELECT 1 FROM provider_credentials WHERE owner_id = ? LIMIT 1")
        .get(this.ownerId);
      const encrypted = this.encrypt(id, provider, secret, !existing);
      const row = this.database.prepare(`
        INSERT INTO provider_credentials (id, owner_id, provider, label, masked_suffix, ciphertext, iv, auth_tag, key_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${metadataColumns}
      `).get(id, this.ownerId, provider, parsedLabel.data, suffix, encrypted.ciphertext,
        encrypted.iv, encrypted.authTag, encrypted.keyVersion);
      return credentialMetadata.parse(row);
    });
  }

  async replace(id: string, secret: Uint8Array) {
    return this.transaction(() => {
      const existing = this.database.prepare("SELECT provider, label FROM provider_credentials WHERE id = ? AND owner_id = ?")
        .get(id, this.ownerId);
      if (!existing) return null;
      const suffix = maskedSuffix(secret, credentialLabel.parse(existing.label));
      const encrypted = this.encrypt(id, credentialProvider.parse(existing.provider), secret, false);
      const row = this.database.prepare(`
        UPDATE provider_credentials SET masked_suffix = ?, ciphertext = ?, iv = ?, auth_tag = ?, key_version = ?,
          generation = generation + 1, test_status = 'untested', last_test_at = NULL
        WHERE id = ? AND owner_id = ? RETURNING ${metadataColumns}
      `).get(suffix, encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion, id, this.ownerId);
      return credentialMetadata.parse(row);
    });
  }

  async remove(id: string) {
    return this.database.prepare("DELETE FROM provider_credentials WHERE id = ? AND owner_id = ?")
      .run(id, this.ownerId).changes === 1;
  }

  async recordTest(id: string, generation: number, result: CredentialTestResult) {
    const status = credentialTestResult.parse(result);
    const row = this.database.prepare(`
      UPDATE provider_credentials SET test_status = ?, last_test_at = CURRENT_TIMESTAMP
      WHERE id = ? AND owner_id = ? AND generation = ? RETURNING ${metadataColumns}
    `).get(status, id, this.ownerId, generation);
    return row ? credentialMetadata.parse(row) : null;
  }

  async withPlaintext<T>(id: string, consumer: (secret: Uint8Array, credential: CredentialUse) => Promise<T>) {
    const row = this.database.prepare(`
      SELECT provider, generation, ciphertext, iv, auth_tag AS authTag, key_version AS keyVersion
      FROM provider_credentials WHERE id = ? AND owner_id = ?
    `).get(id, this.ownerId);
    if (!row) return null;
    const encrypted = encryptedRow.parse(row);
    const { provider, generation } = encrypted;
    const ring = loadLocalVaultKeyring({}, this.env);
    let plaintext: Buffer;
    try {
      plaintext = decryptCredential(encrypted, { credentialId: id, ownerId: this.ownerId, provider }, ring);
    } finally {
      clearVaultKeyring(ring);
    }
    try {
      return await consumer(plaintext, { provider, generation });
    } finally {
      plaintext.fill(0);
    }
  }

  private encrypt(id: string, provider: NewCredential["provider"], secret: Uint8Array, createIfMissing: boolean) {
    const ring = loadLocalVaultKeyring({ createIfMissing }, this.env);
    try {
      return encryptCredential(secret, { credentialId: id, ownerId: this.ownerId, provider }, ring);
    } finally {
      clearVaultKeyring(ring);
    }
  }

  private transaction<T>(operation: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const value = operation();
      this.database.exec("COMMIT");
      return value;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
