import { z } from "zod";

export const credentialProvider = z.enum(["openai"]);
export const credentialLabel = z.string().trim().min(1).max(80).refine((label) => !label.includes("\0"));
export const credentialTestResult = z.enum(["passed", "failed"]);
export const credentialMetadata = z.object({
  id: z.string(),
  provider: credentialProvider,
  label: credentialLabel,
  maskedSuffix: z.string().length(4),
  createdAt: z.string(),
  lastTestAt: z.string().nullable(),
  testStatus: z.union([z.literal("untested"), credentialTestResult]),
});

export type CredentialMetadata = z.infer<typeof credentialMetadata>;
export type NewCredential = Pick<CredentialMetadata, "provider" | "label"> & { secret: Uint8Array };
export type CredentialTestResult = z.infer<typeof credentialTestResult>;
export type CredentialUse = Pick<CredentialMetadata, "provider"> & { generation: number };

export interface CredentialRepository {
  list(): Promise<CredentialMetadata[]>;
  add(input: NewCredential): Promise<CredentialMetadata>;
  replace(id: string, secret: Uint8Array): Promise<CredentialMetadata | null>;
  remove(id: string): Promise<boolean>;
  recordTest(id: string, generation: number, result: CredentialTestResult): Promise<CredentialMetadata | null>;
  withPlaintext<T>(id: string, consumer: (secret: Uint8Array, credential: CredentialUse) => Promise<T>): Promise<T | null>;
}
