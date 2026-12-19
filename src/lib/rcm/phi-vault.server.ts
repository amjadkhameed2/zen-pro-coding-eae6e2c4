// Server-only: encrypted per-case PHI token vault (AES-256-GCM).
// The vault maps tokens -> original identifiers so results can be re-identified
// AFTER the LLM calls. It is encrypted with PHI_VAULT_KEY (env). Without the key the
// vault is NOT persisted (re-identification then only works inside the same request).
import { db } from "../config.server";
import type { VaultEntry } from "./deidentify";

export type StoredVault = { entries: VaultEntry[]; offsetDays: number };

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

export const vaultKeyConfigured = () =>
  !!process.env["PHI_VAULT_KEY"] && process.env["PHI_VAULT_KEY"]!.length >= 16;

async function key(): Promise<CryptoKey> {
  const raw = process.env["PHI_VAULT_KEY"];
  if (!raw || raw.length < 16) throw new Error("PHI_VAULT_KEY (>=16 chars) is not set");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptVault(v: StoredVault): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await key(),
    new TextEncoder().encode(JSON.stringify(v)),
  );
  return { ciphertext: b64(new Uint8Array(ct)), iv: b64(iv) };
}

export async function decryptVault(ciphertext: string, iv: string): Promise<StoredVault> {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(iv) },
    await key(),
    unb64(ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(pt)) as StoredVault;
}

export async function loadVault(caseId: string): Promise<StoredVault | null> {
  if (!vaultKeyConfigured()) return null;
  try {
    const { data } = await db()
      .from("phi_token_vault")
      .select("ciphertext, iv")
      .eq("case_id", caseId)
      .maybeSingle();
    if (!data) return null;
    return await decryptVault(data.ciphertext as string, data.iv as string);
  } catch {
    return null;
  }
}

/** Returns true when persisted. */
export async function saveVault(caseId: string, userId: string, v: StoredVault): Promise<boolean> {
  if (!vaultKeyConfigured()) return false;
  try {
    const enc = await encryptVault(v);
    const { error } = await db()
      .from("phi_token_vault")
      .upsert({
        case_id: caseId,
        user_id: userId,
        ...enc,
        key_version: 1,
        updated_at: new Date().toISOString(),
      });
    return !error;
  } catch {
    return false;
  }
}
