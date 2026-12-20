import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type {
  AiCallMap, AiComposerGroup, AiFeature, AiPolicy, AiProviderConfig, AiProviderKind, AiUsageEntry, DiffSource,
} from '../../shared/types';
import type { Store } from '../db/store';
import { CredentialVault, makeHint } from './credentials';
import type { GitService } from '../git/service';
import { getRepoSnapshot, validateRepo, type ValidatedRepo } from '../git/repository';

export class AiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'AiError';
  }
}

interface CompletionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

interface CompletionRequest {
  config: AiProviderConfig;
  apiKey?: string;
  system: string;
  prompt: string;
  maxTokens?: number;
}

const MAX_CONTEXT_CHARS = 16000;
// OpenAI-compatible reasoning models count reasoning tokens against max_tokens. Keep a generous
// floor so small per-feature caps (connection test, PR title, branch name, ...) are not spent
// entirely on hidden reasoning and leave visible content empty.
const MIN_COMPLETION_TOKENS = 4096;

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function messageFieldText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map((part) => {
    if (typeof part === 'string') return part;
    const p = part as Record<string, unknown>;
    return String(p.text ?? p.content ?? '');
  }).join('');
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED TOKEN]')
    .replace(/\bglpat-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED TOKEN]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED KEY]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED AWS KEY]')
    .replace(/\b(xox[baprs])-[A-Za-z0-9-]{10,}\b/g, '[REDACTED SLACK TOKEN]')
    .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*)(["']?)[^\s"',;]{4,}\2/gi, '$1[REDACTED]');
}

function truncate(text: string, max = MAX_CONTEXT_CHARS): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n… [truncated ${text.length - max} characters to protect context limits]`;
}

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[[{]/);
    if (start < 0) throw new AiError('The AI response did not contain JSON.');
    const open = candidate[start];
    const close = open === '[' ? ']' : '}';
    const end = candidate.lastIndexOf(close);
    if (end <= start) throw new AiError('The AI response did not contain valid JSON.');
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      throw new AiError('The AI response was not valid JSON. Try again or switch models.');
    }
  }
}

export class AiService {
  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly git: GitService,
    private readonly getPolicy: () => AiPolicy | null,
    private readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: string) => void,
    private readonly onUsage?: (usage: { provider: string; model: string; requests: number; tokens: number }) => void,
  ) {}

  private keyId(id: string): string {
    return `ai:${id}`;
  }

  private decorate(config: AiProviderConfig): AiProviderConfig {
    const hint = this.vault.hint(this.keyId(config.id)) ?? config.keyHint;
    const hasKey = this.vault.has(this.keyId(config.id));
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(config.baseUrl);
    return { ...config, hasKey, keyHint: hint, configured: Boolean(config.model && config.baseUrl && (hasKey || config.kind === 'ollama' || local)) };
  }

  listProviders(): AiProviderConfig[] {
    const active = this.store.getActiveProfileId();
    return this.store.listAiProviders().filter((c) => !c.profileId || c.profileId === active).map((c) => this.decorate(c));
  }

  private prefs() {
    return this.store.getPreferences(this.store.getActiveProfileId()).ai;
  }

  saveProvider(args: { id?: string; label: string; kind: AiProviderKind; baseUrl: string; model: string; apiKey?: string; extraHeaders?: Record<string, string> }): AiProviderConfig {
    if (!['openai-compatible', 'anthropic', 'ollama'].includes(args.kind)) throw new AiError(`Unsupported AI provider kind: ${args.kind}`);
    const id = args.id || `ai-${randomUUID().slice(0, 8)}`;
    const existing = this.store.getAiProvider(id);
    const defaults: Record<AiProviderKind, string> = {
      'openai-compatible': 'https://api.openai.com/v1',
      anthropic: 'https://api.anthropic.com/v1',
      ollama: 'http://127.0.0.1:11434',
    };
    const baseUrl = trimSlash(args.baseUrl.trim() || existing?.baseUrl || defaults[args.kind]);
    try {
      const u = new URL(baseUrl);
      if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
    } catch {
      throw new AiError('Enter a valid http(s) base URL for the AI provider.');
    }
    if (!args.model.trim()) throw new AiError('Model name is required.');
    if (!args.label.trim()) throw new AiError('Provider label is required.');
    let keyHint = existing?.keyHint;
    if (args.apiKey !== undefined && args.apiKey.trim() !== '') {
      this.vault.set(this.keyId(id), args.apiKey.trim(), makeHint(args.apiKey.trim()));
      keyHint = makeHint(args.apiKey.trim());
    }
    const config: AiProviderConfig = {
      id, label: args.label.trim(), kind: args.kind, baseUrl, model: args.model.trim(),
      profileId: existing?.profileId ?? this.store.getActiveProfileId(),
      hasKey: Boolean(keyHint), keyHint, configured: false, extraHeaders: args.extraHeaders ?? existing?.extraHeaders ?? {},
    };
    this.store.saveAiProvider(config);
    return this.decorate(config);
  }

  removeProvider(id: string): void {
    this.store.deleteAiProvider(id);
    this.vault.delete(this.keyId(id));
  }

  private async complete(req: CompletionRequest): Promise<CompletionResult> {
    const { config, apiKey, system, prompt } = req;
    const maxTokens = req.maxTokens ?? 1400;
    const label = config.label;
    if (config.kind === 'openai-compatible') {
      const url = `${config.baseUrl}/chat/completions`;
      const doRequest = async (minimal: boolean): Promise<CompletionResult> => {
        const body: Record<string, unknown> = { model: config.model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], stream: false };
        if (!minimal) {
          body.temperature = 0.2;
          body.max_tokens = Math.max(maxTokens, MIN_COMPLETION_TOKENS);
        }
        let res: Response;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...(config.extraHeaders ?? {}) },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(120000),
          });
        } catch (err) {
          throw new AiError(`${label} request failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        const text = await res.text();
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          /* non-JSON */
        }
        if (!res.ok) {
          const msg = String((json.error as Record<string, unknown> | undefined)?.message ?? json.message ?? text.slice(0, 300) ?? res.statusText);
          if (!minimal && res.status === 400 && /max_tokens|temperature|unsupported/i.test(msg)) return doRequest(true);
          throw new AiError(`${label} (${res.status}): ${msg}`, res.status);
        }
        const choices = Array.isArray(json.choices) ? (json.choices as Record<string, unknown>[]) : [];
        const choice = (choices[0] ?? {}) as Record<string, unknown>;
        const message = (choice.message ?? {}) as Record<string, unknown>;
        let content = messageFieldText(message.content);
        // Some gateways (notably OpenCode Go's DeepSeek V4.1 Flash route) intermittently send the
        // assistant's reply only in reasoning_content/reasoning with empty/null content.
        if (!content.trim()) {
          for (const fallback of [message.reasoning_content, message.reasoning, choice.reasoning_content, choice.reasoning]) {
            const text = messageFieldText(fallback);
            if (text.trim()) {
              content = text;
              break;
            }
          }
        }
        if (!content.trim()) {
          const finish = typeof choice.finish_reason === 'string' ? choice.finish_reason : 'unknown';
          throw new AiError(`${label} returned an empty response (finish_reason: ${finish}). The model may have spent its output budget on reasoning or stopped before producing visible text; try again or switch models.`);
        }
        const usage = (json.usage ?? {}) as Record<string, unknown>;
        return {
          text: content.trim(),
          inputTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : estimateTokens(system + prompt),
          outputTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : estimateTokens(content),
        };
      };
      return doRequest(false);
    }
    if (config.kind === 'anthropic') {
      let res: Response;
      try {
        res = await fetch(`${config.baseUrl}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey ?? '', 'anthropic-version': '2023-06-01', ...(config.extraHeaders ?? {}) },
          body: JSON.stringify({ model: config.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
          signal: AbortSignal.timeout(120000),
        });
      } catch (err) {
        throw new AiError(`${label} request failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        /* ignore */
      }
      if (!res.ok) throw new AiError(`${label} (${res.status}): ${String((json.error as Record<string, unknown> | undefined)?.message ?? text.slice(0, 300))}`, res.status);
      const content = Array.isArray(json.content) ? (json.content as Record<string, unknown>[]).filter((c) => c.type === 'text').map((c) => String(c.text ?? '')).join('') : '';
      if (!content.trim()) throw new AiError(`${label} returned an empty response.`);
      const usage = (json.usage ?? {}) as Record<string, unknown>;
      return {
        text: content.trim(),
        inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : estimateTokens(system + prompt),
        outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : estimateTokens(content),
      };
    }
    // Ollama native API
    let res: Response;
    try {
      res = await fetch(`${config.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(config.extraHeaders ?? {}) },
        body: JSON.stringify({ model: config.model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], options: { temperature: 0.2 } }),
        signal: AbortSignal.timeout(180000),
      });
    } catch (err) {
      throw new AiError(`Cannot reach Ollama at ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* ignore */
    }
    if (!res.ok) throw new AiError(`Ollama (${res.status}): ${String(json.error ?? text.slice(0, 300))}`, res.status);
    const content = String((json.message as Record<string, unknown> | undefined)?.content ?? '');
    if (!content.trim()) throw new AiError('Ollama returned an empty response.');
    return {
      text: content.trim(),
      inputTokens: typeof json.prompt_eval_count === 'number' ? json.prompt_eval_count : estimateTokens(system + prompt),
      outputTokens: typeof json.eval_count === 'number' ? json.eval_count : estimateTokens(content),
    };
  }

  async testProvider(id: string): Promise<{ ok: boolean; message: string }> {
    const config = this.store.getAiProvider(id);
    if (!config) return { ok: false, message: 'AI provider not found.' };
    const apiKey = this.vault.get(this.keyId(id));
    try {
      const res = await this.complete({ config, apiKey, system: 'You are a connectivity test.', prompt: 'Reply with exactly: OK', maxTokens: 512 });
      const updated = { ...config, configured: true };
      this.store.saveAiProvider(updated);
      return { ok: true, message: `Connected to ${config.label} (${config.model}). Response: ${res.text.slice(0, 40)}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  private effectiveSettings(): { config: AiProviderConfig; apiKey?: string; redact: boolean; limitRequests: number; limitTokens: number } {
    const prefs = this.prefs();
    if (!prefs.enabled) throw new AiError('AI is disabled. Enable it in Preferences ▸ AI and configure a provider with your own key or local model.');
    const config = this.store.getAiProvider(prefs.activeProviderId);
    if (!config) throw new AiError('No active AI provider selected. Configure one in Preferences ▸ AI.');
    const decorated = this.decorate(config);
    if (!decorated.configured) throw new AiError(`${config.label} is not fully configured (base URL, model, and API key for hosted providers).`);
    const policy = this.getPolicy();
    if (policy) {
      if (!policy.byokEnabled) throw new AiError('Your organization AI policy disables bring-your-own-key providers.');
      if (policy.allowedProviders.length > 0 && !policy.allowedProviders.includes(config.kind)) {
        throw new AiError(`Your organization AI policy does not allow ${config.kind} providers.`);
      }
    }
    const apiKey = this.vault.get(this.keyId(config.id));
    const redact = prefs.redactSecrets || Boolean(policy?.redactSecrets);
    const reqLimits = [prefs.dailyRequestLimit, policy?.dailyRequestLimit ?? 0].filter((n) => n > 0);
    const tokLimits = [prefs.dailyTokenLimit, policy?.dailyTokenLimit ?? 0].filter((n) => n > 0);
    const limitRequests = reqLimits.length ? Math.min(...reqLimits) : 0;
    const limitTokens = tokLimits.length ? Math.min(...tokLimits) : 0;
    return { config, apiKey, redact, limitRequests, limitTokens };
  }

  private checkLimits(eff: { limitRequests: number; limitTokens: number }): void {
    const today = this.store.aiUsageToday();
    if (eff.limitRequests > 0 && today.requests >= eff.limitRequests) throw new AiError(`Daily AI request limit reached (${today.requests}/${eff.limitRequests}). Adjust it in Preferences ▸ AI.`);
    if (eff.limitTokens > 0 && today.tokens >= eff.limitTokens) throw new AiError(`Daily AI token limit reached (${today.tokens}/${eff.limitTokens}). Adjust it in Preferences ▸ AI.`);
  }

  private async runCompletion(feature: AiFeature, system: string, prompt: string, extraInstructions: string, maxTokens = 1400): Promise<{ text: string; providerId: string; model: string }> {
    const eff = this.effectiveSettings();
    this.checkLimits(eff);
    if (!eff.config.baseUrl) throw new AiError('AI provider base URL is missing.');
    const policy = this.getPolicy();
    const globalInstr = this.prefs().globalInstructions.trim();
    const fullSystem = [system, globalInstr, extraInstructions].filter(Boolean).join('\n\n');
    const finalPrompt = eff.redact ? redactSecrets(prompt) : prompt;
    try {
      const res = await this.complete({ config: eff.config, apiKey: eff.apiKey, system: fullSystem, prompt: finalPrompt, maxTokens });
      this.store.addAiUsage({ ts: Date.now(), providerId: eff.config.id, model: eff.config.model, feature, inputTokens: res.inputTokens, outputTokens: res.outputTokens, requests: 1, ok: true });
      this.log?.('info', `AI ${feature} completed via ${eff.config.label}/${eff.config.model} (${res.inputTokens + res.outputTokens} tokens)`);
      try {
        this.onUsage?.({ provider: eff.config.kind, model: eff.config.model, requests: 1, tokens: res.inputTokens + res.outputTokens });
      } catch {
        /* usage reporting must never fail the AI request */
      }
      void policy;
      return { text: res.text, providerId: eff.config.id, model: eff.config.model };
    } catch (err) {
      this.store.addAiUsage({ ts: Date.now(), providerId: eff.config.id, model: eff.config.model, feature, inputTokens: estimateTokens(fullSystem + finalPrompt), outputTokens: 0, requests: 1, ok: false, error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  }

  private async repoContext(repoPath: string): Promise<{ v: ValidatedRepo; snap: Awaited<ReturnType<GitService['snapshot']>> }> {
    if (!repoPath) throw new AiError('A repository is required for this AI action.');
    const v = await validateRepo(this.git.runner, repoPath);
    const snap = await this.git.snapshot(v.path, v);
    return { v, snap };
  }

  private async rawDiff(repoPath: string, args: string[]): Promise<string> {
    try {
      return (await this.git.runner.run(repoPath, args, { env: { GIT_OPTIONAL_LOCKS: '0' }, maxBuffer: 8 * 1024 * 1024 })).stdout;
    } catch {
      return '';
    }
  }

  private async diffForAi(repoPath: string, source: DiffSource): Promise<string> {
    const res = await this.git.invoke(repoPath, 'getDiff', { source });
    const chunks: string[] = [];
    for (const f of res.files) {
      chunks.push(`File: ${f.path} (${f.status}) +${f.additions}/-${f.deletions}`);
      for (const h of f.hunks) {
        chunks.push(h.header);
        for (const l of h.lines) chunks.push((l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : l.kind === 'context' ? ' ' : '') + l.content);
      }
    }
    return truncate(chunks.join('\n'));
  }

  private async workingDiff(repoPath: string): Promise<{ diff: string; files: string[] }> {
    const { v, snap } = await this.repoContext(repoPath);
    let diff = await this.rawDiff(v.path, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '-M']);
    if (!diff.trim()) diff = await this.rawDiff(v.path, ['diff', '--cached', '--no-color', '--no-ext-diff', '-M']);
    // Include untracked file contents as additions.
    const untracked = snap.files.filter((f) => f.kind === 'untracked');
    for (const f of untracked.slice(0, 20)) {
      try {
        const abs = resolve(v.path, f.path);
        const rel = relative(v.path, abs);
        if (rel.startsWith('..') || !existsSync(abs)) continue;
        const content = readFileSync(abs, 'utf8');
        if (content.includes('\u0000')) {
          diff += `\ndiff --git a/${f.path} b/${f.path}\nnew file mode 100644\nBinary file (not shown)\n`;
        } else {
          diff += `\ndiff --git a/${f.path} b/${f.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${f.path}\n@@ -0,0 +1,${content.split('\n').length} @@\n${content.split('\n').map((l) => `+${l}`).join('\n')}\n`;
        }
      } catch {
        /* binary or unreadable file */
      }
    }
    return { diff: truncate(diff), files: snap.files.map((f) => f.path) };
  }

  async generate(args: { feature: AiFeature; repoPath?: string; payload?: Record<string, unknown>; customPrompt?: string }): Promise<{ text: string; providerId: string; model: string }> {
    const prefs = this.prefs();
    const payload = args.payload ?? {};
    const feature = args.feature;
    const extra = (specific: string): string => [specific, prefs.commitInstructions && feature === 'commit-message' ? prefs.commitInstructions : '', prefs.explainInstructions && feature.startsWith('explain') ? prefs.explainInstructions : '', prefs.conflictInstructions && feature === 'conflict-resolution' ? prefs.conflictInstructions : '', prefs.prInstructions && feature.startsWith('pr-') ? prefs.prInstructions : ''].filter(Boolean).join('\n');

    if (feature === 'commit-message') {
      const { v, snap } = await this.repoContext(args.repoPath ?? '');
      const staged = snap.files.filter((f) => f.staged || f.conflicted);
      if (staged.length === 0) throw new AiError('Stage some changes first so the AI can summarize them.');
      const diff = await this.diffForAi(v.path, { type: 'staged' });
      if (!diff.trim()) throw new AiError('No staged diff is available for the AI.');
      return this.runCompletion(feature, 'You write clear Git commit messages. Reply with only the commit message in plain text (no markdown fences, no quotes). First line: imperative summary, max 72 characters. Then optionally a blank line and a concise body wrapped at 72 characters explaining what changed and why.', `Staged changes:\n${diff}`, extra('Use Conventional Commits style when it fits the change.'), 500);
    }
    if (feature === 'explain-commit') {
      const sha = String(payload.sha ?? '');
      const details = await this.git.invoke(args.repoPath ?? '', 'getCommitDetails', { sha });
      const diff = await this.diffForAi(args.repoPath ?? '', { type: 'commit', sha });
      return this.runCompletion(feature, 'You explain Git commits to developers. Reply in concise plain text (short summary + bullet points). Explain intent, behavior changes, and any risks you can infer from the actual diff.', `Commit: ${details.sha}\nAuthor: ${details.authorName}\nMessage:\n${details.subject}\n\n${details.body}\n\nDiff:\n${diff}`, extra(''), 800);
    }
    if (feature === 'explain-branch') {
      const { v, snap } = await this.repoContext(args.repoPath ?? '');
      const branch = String(payload.branch ?? snap.head.branch ?? '');
      if (!branch) throw new AiError('No branch selected to explain.');
      let base = String(payload.base ?? '');
      if (!base) {
        const cur = snap.branches.find((b) => !b.isRemote && b.name === branch);
        base = cur?.upstream || ['main', 'master'].find((n) => n !== branch && snap.branches.some((b) => !b.isRemote && b.name === n)) || '';
      }
      if (!base) throw new AiError('Could not determine a base branch. Pass a base branch to compare against.');
      const log = (await this.git.runner.run(v.path, ['log', '--format=%h %s%n%b', `${base}..${branch}`], { env: { GIT_OPTIONAL_LOCKS: '0' } }).catch(() => ({ stdout: '' }))).stdout;
      const diff = await this.rawDiff(v.path, ['diff', '--no-color', '--no-ext-diff', '-M', `${base}...${branch}`]);
      if (!log.trim()) throw new AiError(`Branch "${branch}" has no commits ahead of "${base}".`);
      return this.runCompletion(feature, 'You summarize feature branches for code reviewers. Produce a plain-text summary of what this branch changes, why it appears to exist, notable risks, and a short review checklist. Base it only on the commits and diff.', `Branch: ${branch}\nBase: ${base}\n\nCommits:\n${truncate(log, 6000)}\n\nDiff:\n${truncate(diff)}`, extra(''), 900);
    }
    if (feature === 'explain-working') {
      const { diff } = await this.workingDiff(args.repoPath ?? '');
      if (!diff.trim()) throw new AiError('No working-directory changes to explain.');
      return this.runCompletion(feature, 'You summarize uncommitted working changes. Reply in plain text with a short overview and bullet points describing each logical change and anything that looks unfinished or risky.', `Working directory diff:\n${diff}`, extra(''), 800);
    }
    if (feature === 'conflict-resolution') {
      const file = await this.git.invoke(args.repoPath ?? '', 'getConflictFile', { path: String(payload.path ?? '') });
      if (file.binary) throw new AiError('Binary conflicts must be resolved by choosing current or incoming content.');
      return this.runCompletion(feature, 'You help resolve Git merge conflicts. You receive the current version, common ancestor, and incoming version of a file. Produce a single merged version of the whole file that preserves the intent of both sides. Reply with ONLY the merged file content (no explanations, no markdown fences). Do not include conflict markers.', `Current (ours):\n${file.oursText}\n\nCommon ancestor (base):\n${file.baseText}\n\nIncoming (theirs):\n${file.theirsText}`, extra('If the changes are incompatible, prefer keeping both intents in a coherent way and preserve surrounding code exactly.'), 2500);
    }
    if (feature === 'pr-title') {
      const ctx = await this.prContext(args.repoPath ?? '', String(payload.sourceBranch ?? ''), String(payload.targetBranch ?? ''));
      return this.runCompletion(feature, 'Write a concise pull request title (max 72 characters) for the changes below. Reply with only the title text.', ctx, extra(''), 80);
    }
    if (feature === 'pr-description') {
      const ctx = await this.prContext(args.repoPath ?? '', String(payload.sourceBranch ?? ''), String(payload.targetBranch ?? ''));
      return this.runCompletion(feature, 'Write a clear pull request description in Markdown with a short Summary section and a Test plan section with checklist items. Base it only on the diff.', ctx, extra(''), 700);
    }
    if (feature === 'stash-message') {
      const { diff } = await this.workingDiff(args.repoPath ?? '');
      if (!diff.trim()) throw new AiError('No changes to describe for a stash message.');
      const res = await this.runCompletion(feature, 'Write a short work-in-progress stash message (max 60 characters), plain text only.', `Changes being stashed:\n${diff}`, extra(''), 60);
      return { ...res, text: res.text.replace(/^["'`]|["'`]$/g, '').split('\n')[0].slice(0, 80) };
    }
    if (feature === 'code-review') {
      let diff = '';
      if (payload.sha) diff = await this.diffForAi(args.repoPath ?? '', { type: 'commit', sha: String(payload.sha) });
      else if (payload.sourceBranch && payload.targetBranch) {
        const { v } = await this.repoContext(args.repoPath ?? '');
        diff = truncate(await this.rawDiff(v.path, ['diff', '--no-color', '--no-ext-diff', '-M', `${String(payload.targetBranch)}...${String(payload.sourceBranch)}`]));
      } else diff = (await this.workingDiff(args.repoPath ?? '')).diff;
      if (!diff.trim()) throw new AiError('Nothing to review in the selected changes.');
      return this.runCompletion(feature, 'You are a careful senior code reviewer. Review only the provided diff. Reply in plain text with sections: Summary, Findings (ordered by severity, each with file and reasoning), Questions, and Suggested tests. If you see no issues, say so honestly.', `Diff to review:\n${diff}`, extra(''), 1200);
    }
    if (feature === 'changelog') {
      const { v } = await this.repoContext(args.repoPath ?? '');
      const from = String(payload.from ?? '');
      const to = String(payload.to ?? 'HEAD');
      const range = from ? `${from}..${to}` : to;
      const log = (await this.git.runner.run(v.path, ['log', '--format=%h %s%n%b', range], { env: { GIT_OPTIONAL_LOCKS: '0' } })).stdout;
      if (!log.trim()) throw new AiError('No commits found in the selected range.');
      return this.runCompletion(feature, 'Generate a Markdown changelog for the commits below. Group under Features, Fixes, Improvements, and Other. Use concise bullet points and include short commit hashes in parentheses. Do not invent changes.', `Commits (${range}):\n${truncate(log, 14000)}`, extra(''), 1200);
    }
    // custom
    const prompt = args.customPrompt?.trim() || String(payload.prompt ?? '').trim();
    if (!prompt) throw new AiError('Enter a prompt for the custom AI request.');
    let context = '';
    if (args.repoPath && payload.includeDiff !== false) {
      const w = await this.workingDiff(args.repoPath).catch(() => ({ diff: '', files: [] }));
      if (w.diff.trim()) context = `\n\nRepository working diff:\n${w.diff}`;
    }
    return this.runCompletion('custom', 'You are a helpful assistant embedded in a Git desktop client. Answer accurately and concisely. Never claim to have performed Git operations.', `${prompt}${context}`, prefs.commitInstructions, 1400);
  }

  private async prContext(repoPath: string, sourceBranch: string, targetBranch: string): Promise<string> {
    const { v, snap } = await this.repoContext(repoPath);
    const source = sourceBranch || snap.head.branch || '';
    if (!source) throw new AiError('No source branch selected.');
    const target = targetBranch || 'main';
    const log = (await this.git.runner.run(v.path, ['log', '--format=%h %s%n%b', `${target}..${source}`], { env: { GIT_OPTIONAL_LOCKS: '0' } }).catch(() => ({ stdout: '' }))).stdout;
    const diff = await this.rawDiff(v.path, ['diff', '--no-color', '--no-ext-diff', '-M', `${target}...${source}`]);
    if (!log.trim() && !diff.trim()) throw new AiError(`No changes found between ${target} and ${source}.`);
    return `Source: ${source}\nTarget: ${target}\n\nCommits:\n${truncate(log, 5000)}\n\nDiff:\n${truncate(diff, 10000)}`;
  }

  async composeCommits(repoPath: string): Promise<{ groups: AiComposerGroup[] }> {
    const { diff, files } = await this.workingDiff(repoPath);
    if (!diff.trim() || files.length === 0) throw new AiError('There are no working-directory changes to compose.');
    const res = await this.runCompletion('commit-composer', 'You organize uncommitted changes into logical commits. Reply ONLY with a JSON object: {"groups":[{"title":"short label","message":"imperative commit summary max 72 chars","description":"optional body","files":["path1","path2"]}]}. Every changed file must appear in at least one group, using exact repository-relative paths from the input. Prefer 1-4 cohesive groups; a group may not be empty. Do not invent files.', `Changed files:\n${files.join('\n')}\n\nDiff:\n${diff}\n\nReturn only valid JSON.`, this.prefs().commitInstructions, 1400);
    const parsed = extractJson(res.text);
    const rawGroups = Array.isArray(parsed) ? parsed : (parsed as Record<string, unknown>).groups;
    if (!Array.isArray(rawGroups) || rawGroups.length === 0) throw new AiError('The AI did not return any usable commit groups.');
    const fileSet = new Set(files);
    const groups: AiComposerGroup[] = [];
    const seen = new Set<string>();
    for (const raw of rawGroups) {
      const g = raw as Record<string, unknown>;
      const gFiles = Array.isArray(g.files) ? g.files.map(String).filter((f) => fileSet.has(f)) : [];
      const msg = String(g.message ?? '').trim();
      if (!msg || gFiles.length === 0) continue;
      groups.push({ title: String(g.title ?? msg).trim(), message: msg, description: g.description ? String(g.description) : undefined, files: gFiles });
      gFiles.forEach((f) => seen.add(f));
    }
    if (groups.length === 0) throw new AiError('The AI response did not contain valid commit groups. Try again.');
    // Any files the model omitted are appended to a final housekeeping group so nothing is silently lost.
    const missing = files.filter((f) => !seen.has(f));
    if (missing.length > 0) groups.push({ title: 'Remaining changes', message: 'chore: include remaining changes', files: missing });
    return { groups };
  }

  async applyComposerBucket(repoPath: string, files: string[], message: string, description?: string): Promise<{ sha: string }> {
    const snap = await this.git.snapshot(repoPath);
    const changed = new Set(snap.files.map((f) => f.path));
    const valid = files.filter((f) => changed.has(f));
    if (valid.length === 0) throw new AiError('None of the selected files have pending changes.');
    await this.git.invoke(snap.path, 'stage', { paths: valid });
    const committed = await this.git.invoke(snap.path, 'commit', { message, description });
    return { sha: committed.sha };
  }

  usage(limit = 200): { entries: AiUsageEntry[]; today: { requests: number; tokens: number }; policy?: AiPolicy | null } {
    return { entries: this.store.listAiUsage(limit), today: this.store.aiUsageToday(), policy: this.getPolicy() };
  }

  async invoke<A extends keyof AiCallMap>(action: A, rawArgs: AiCallMap[A]['args']): Promise<AiCallMap[A]['result']> {
    const args = rawArgs as Record<string, unknown>;
    switch (action) {
      case 'saveProvider':
        return this.saveProvider(args as unknown as Parameters<AiService['saveProvider']>[0]) as AiCallMap[A]['result'];
      case 'removeProvider':
        this.removeProvider(String(args.id));
        return undefined as AiCallMap[A]['result'];
      case 'listProviders':
        return this.listProviders() as AiCallMap[A]['result'];
      case 'testProvider':
        return (await this.testProvider(String(args.id))) as AiCallMap[A]['result'];
      case 'testProviderConfig': {
        const cfg = args as unknown as { id?: string; label: string; kind: AiProviderKind; baseUrl: string; model: string; apiKey?: string; extraHeaders?: Record<string, string> };
        const existingKey = cfg.id ? this.vault.get(this.keyId(cfg.id)) : undefined;
        const config: AiProviderConfig = { id: cfg.id || 'atlasgit', label: cfg.label, kind: cfg.kind, baseUrl: trimSlash(cfg.baseUrl), model: cfg.model, hasKey: Boolean(cfg.apiKey || existingKey), configured: true, extraHeaders: cfg.extraHeaders ?? {} };
        try {
          const res = await this.complete({ config, apiKey: cfg.apiKey?.trim() || existingKey, system: 'You are a connectivity test.', prompt: 'Reply with exactly: OK', maxTokens: 512 });
          return { ok: true, message: `Connected to ${config.label} (${config.model}). Response: ${res.text.slice(0, 40)}` } as AiCallMap[A]['result'];
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) } as AiCallMap[A]['result'];
        }
      }
      case 'listModels': {
        const cfg = args as unknown as { id?: string; label?: string; kind: AiProviderKind; baseUrl: string; apiKey?: string; extraHeaders?: Record<string, string> };
        const key = cfg.apiKey?.trim() || (cfg.id ? this.vault.get(this.keyId(cfg.id)) : undefined);
        if (cfg.kind === 'azure-openai') throw new AiError('Model list is not available for Azure OpenAI; enter the deployment name manually.');
        const url = `${trimSlash(cfg.baseUrl)}${cfg.kind === 'ollama' && !/\/v1$/.test(trimSlash(cfg.baseUrl)) ? '/api/tags' : '/models'}`;
        const res = await fetch(url, { headers: { ...(cfg.kind === 'anthropic' ? { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' } : key ? { Authorization: `Bearer ${key}` } : {}), ...(cfg.extraHeaders ?? {}) }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new AiError(`${cfg.label ?? 'AI provider'} (${res.status}): could not load models`);
        const json = (await res.json()) as { data?: { id?: string }[]; models?: { name?: string; model?: string; id?: string }[] };
        const models = [...(json.data ?? []).map((m) => m.id ?? ''), ...(json.models ?? []).map((m) => m.id ?? m.name ?? m.model ?? '')].filter(Boolean).sort((a, b) => a.localeCompare(b));
        return { models } as AiCallMap[A]['result'];
      }
      case 'generate':
        return (await this.generate(args as unknown as Parameters<AiService['generate']>[0])) as AiCallMap[A]['result'];
      case 'composeCommits':
        return (await this.composeCommits(String(args.repoPath))) as AiCallMap[A]['result'];
      case 'usage':
        return this.usage(Number(args.limit ?? 200)) as AiCallMap[A]['result'];
      case 'clearUsage':
        this.store.clearAiUsage();
        return undefined as AiCallMap[A]['result'];
      case 'applyComposerBucket':
        return (await this.applyComposerBucket(String(args.repoPath), args.files as string[], String(args.message), args.description as string | undefined)) as AiCallMap[A]['result'];
      default: {
        const never: never = action;
        throw new Error(`Unknown AI action: ${String(never)}`);
      }
    }
  }
}

export type { AiProviderConfig, DiffSource };
