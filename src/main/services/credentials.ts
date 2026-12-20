import type { Store } from '../db/store';

export interface CipherBackend {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(cipher: Buffer): string;
}

export class CredentialVault {
  constructor(private readonly store: Store, private readonly backend: CipherBackend) {}

  private assertAvailable(): void {
    if (!this.backend.isAvailable()) {
      throw new Error('Secure credential storage (Windows DPAPI / Electron safeStorage) is unavailable. Credentials are never stored in plaintext.');
    }
  }

  set(id: string, secret: string, hint = ''): void {
    this.assertAvailable();
    if (!secret) throw new Error('Secret is empty');
    const cipher = this.backend.encrypt(secret);
    this.store.setCredential(id, new Uint8Array(cipher), hint);
  }

  get(id: string): string | undefined {
    const row = this.store.getCredential(id);
    if (!row) return undefined;
    this.assertAvailable();
    try {
      return this.backend.decrypt(Buffer.from(row.cipher));
    } catch {
      return undefined;
    }
  }

  has(id: string): boolean {
    return Boolean(this.store.getCredential(id));
  }

  hint(id: string): string | undefined {
    return this.store.getCredential(id)?.hint;
  }

  delete(id: string): void {
    this.store.deleteCredential(id);
  }
}

export function makeHint(secret: string): string {
  const s = secret.trim();
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 3)}…${s.slice(-3)}`;
}
