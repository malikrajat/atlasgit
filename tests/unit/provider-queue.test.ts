import { beforeEach, describe, expect, it } from 'vitest';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
  removeItem(key: string): void { this.map.delete(key); }
  clear(): void { this.map.clear(); }
  key(index: number): string | null { return Array.from(this.map.keys())[index] ?? null; }
  get length(): number { return this.map.size; }
}

const storage = new MemoryStorage();
const listeners: string[] = [];

(globalThis as unknown as Record<string, unknown>).window = {
  localStorage: storage,
  dispatchEvent: (event: Event) => { listeners.push(event.type); return true; },
  addEventListener: () => undefined,
  setInterval: () => 0,
  setTimeout: () => 0,
};
class TestCustomEvent extends Event {
  detail: unknown;
  constructor(type: string, init?: { detail?: unknown }) { super(type); this.detail = init?.detail; }
}
(globalThis as unknown as Record<string, unknown>).CustomEvent = TestCustomEvent;

const queue = await import('../../src/renderer/utils/providerQueue');

function setOnline(online: boolean): void {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: online }, configurable: true });
}

describe('provider offline queue hardening', () => {
  beforeEach(() => {
    storage.clear();
    listeners.length = 0;
    setOnline(false);
    queue.sanitizeProviderStorage();
  });

  it('redacts token-bearing query strings and known token formats', () => {
    const text = 'GET https://api.trello.com/1/members/me?key=key123&token=secret456&fields=id failed; Authorization: Bearer ghp_abcdefgh12345678';
    const redacted = queue.redactSensitiveText(text);
    expect(redacted).not.toContain('secret456');
    expect(redacted).not.toContain('key123');
    expect(redacted).not.toContain('ghp_abcdefgh12345678');
    expect(redacted).toContain('key=[REDACTED]');
    expect(redacted).toContain('token=[REDACTED]');
    expect(redacted).toContain('fields=id');
  });

  it('never enqueues secret-bearing actions or nested sensitive args', () => {
    expect(queue.canQueueProviderWrite('saveActionSecret', { repoFullName: 'acme/app', name: 'TOKEN', value: 'supersecret' })).toBe(false);
    expect(queue.canQueueProviderWrite('batchProviderActions', { calls: [{ id: 'p', action: 'saveActionSecret', args: { value: 'nested-secret' } }] })).toBe(false);
    expect(queue.canQueueProviderWrite('saveDependabotSecret', { repoFullName: 'acme/app', name: 'TOKEN', value: 'x' })).toBe(false);
    expect(queue.canQueueProviderWrite('saveWebhook', { repoFullName: 'acme/app', config: { url: 'https://example.test', secret: 'shh' } })).toBe(false);
    expect(queue.canQueueProviderWrite('commentIssue', { repoFullName: 'acme/app', number: 1, body: 'hello' })).toBe(true);
    expect(queue.canQueueProviderWrite('listIssues', { repoFullName: 'acme/app' })).toBe(false);

    const added = queue.enqueueProviderWrite('p1', 'GitHub', 'saveActionSecret', { repoFullName: 'acme/app', value: 'supersecret' }, 'offline');
    expect(added).toBeNull();
    expect(queue.listProviderQueue()).toHaveLength(0);
    expect(storage.getItem('atlasgit.provider.queue.v1') ?? '').not.toContain('supersecret');
  });

  it('drops legacy queued secrets and redacts legacy audit messages on migration', () => {
    storage.setItem('atlasgit.provider.queue.v1', JSON.stringify([
      { id: 'q1', action: 'saveActionSecret', args: { value: 'legacy-secret' }, attempts: 1 },
      { id: 'q2', action: 'commentIssue', args: { body: 'https://api.example.test/x?token=leak-me' }, attempts: 1, lastError: 'failed https://api.example.test/x?token=leak-me' },
    ]));
    storage.setItem('atlasgit.provider.audit.v1', JSON.stringify([
      { id: 'a1', action: 'listIssues', ok: false, message: 'request failed: https://trello.test/1?key=k1&token=t1', target: '' },
    ]));
    queue.sanitizeProviderStorage();
    const queueRaw = storage.getItem('atlasgit.provider.queue.v1') ?? '';
    const auditRaw = storage.getItem('atlasgit.provider.audit.v1') ?? '';
    expect(queueRaw).not.toContain('legacy-secret');
    expect(queueRaw).not.toContain('leak-me');
    expect(auditRaw).not.toContain('t1');
    expect(auditRaw).not.toContain('k1');
    expect(queue.listProviderQueue().map((item) => item.action)).toEqual(['commentIssue']);
  });

  it('queues safe writes only when the browser is definitely offline and redacts stored errors', () => {
    setOnline(true);
    expect(queue.isDefinitelyOfflineError(new Error('request failed: timed out'))).toBe(false);
    setOnline(false);
    expect(queue.isDefinitelyOfflineError(new Error('request failed: timed out'))).toBe(true);
    expect(queue.isDefinitelyOfflineError(new Error('validation failed: title is required'))).toBe(false);

    const item = queue.enqueueProviderWrite('p1', 'GitHub', 'commentIssue', { repoFullName: 'acme/app', number: 2, body: 'hi' }, 'request failed https://api.example/x?token=secret');
    expect(item).not.toBeNull();
    const raw = storage.getItem('atlasgit.provider.queue.v1') ?? '';
    expect(raw).toContain('commentIssue');
    expect(raw).not.toContain('secret');
  });

  it('bounds the queue and eventually removes items that keep failing', async () => {
    for (let i = 0; i < 105; i += 1) {
      const item = queue.enqueueProviderWrite('p1', 'GitHub', 'commentIssue', { repoFullName: `acme/app${i}`, number: i + 1, body: 'x' }, 'offline');
      expect(item).not.toBeNull();
    }
    expect(queue.listProviderQueue().length).toBeLessThanOrEqual(100);

    queue.clearProviderQueue();
    queue.enqueueProviderWrite('p1', 'GitHub', 'commentIssue', { repoFullName: 'acme/app', number: 1, body: 'x' }, 'offline');
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await queue.flushProviderQueue(async () => { throw new Error('server rejected'); }, undefined, { force: true });
    }
    expect(queue.listProviderQueue()).toHaveLength(0);
  });
});
