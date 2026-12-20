import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Archive, Check, CircleDot, Copy, Download, FileDiff, FilePlus2, FileText, GitBranch, GitCommitHorizontal,
  GitPullRequest, Info, Lightbulb, ListChecks, MessageSquare, Play, Rocket, Send, ShieldCheck, Sparkles, Tag, Trash2, Undo2, Upload,
  Wand2, X,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import type { CopilotCommandStep, CopilotMessage, RepoSnapshot } from '../../shared/types';
import {
  changelogAction, composeCommitsAction, confirmAiSend, ensureAiReady, executeCopilotPlan, explainAction, generateCommitMessageAction,
  generateGitignoreAction, planCopilotCommand, preCommitReviewAction, prePushReviewAction, repoBriefAction, standupSummaryAction,
  stashWithAiMessageAction, suggestBranchNameAction,
} from '../actions';
import { Spinner } from './ui';

const CHAT_PROMPTS = [
  'What should I do next?',
  'Summarize my uncommitted changes',
  'Summarize my current branch vs main',
  'Draft a commit message for staged changes',
  'How do I safely undo my last commit?',
];

const DO_EXAMPLES = [
  'Create a branch for fixing the login bug',
  'Stage all changes and commit them with a clear message',
  'Stash my work with a descriptive message',
  'Undo my last commit',
  'Fetch and prune remote branches',
  'Create a tag for the current release',
];

function uid(): string {
  try { return crypto.randomUUID(); } catch { return `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
}

function stepTitle(step: CopilotCommandStep): string {
  switch (step.action) {
    case 'create-branch': return `Create branch ${step.name ?? ''}`;
    case 'checkout-branch': return `Switch to ${step.name ?? 'branch'}`;
    case 'stage-files': return `Stage ${step.paths?.length ?? 0} file${(step.paths?.length ?? 0) === 1 ? '' : 's'}`;
    case 'unstage-files': return `Unstage ${step.paths?.length ?? 0} file${(step.paths?.length ?? 0) === 1 ? '' : 's'}`;
    case 'discard-files': return `Discard ${step.paths?.length ?? 0} file${(step.paths?.length ?? 0) === 1 ? '' : 's'}`;
    case 'commit': return `Commit: ${step.message ?? ''}`;
    case 'stash-push': return 'Stash working changes';
    case 'stash-pop': return `Restore stash@{${step.index ?? 0}}`;
    case 'pull': return `Pull (${step.mode ?? 'ff'})`;
    case 'push': return 'Push current branch';
    case 'fetch': return step.prune === false ? 'Fetch remotes' : 'Fetch remotes & prune';
    case 'create-tag': return `Create ${step.annotated ? 'annotated ' : ''}tag ${step.name ?? ''}`;
    case 'undo': return 'Undo last Git operation';
    case 'redo': return 'Redo Git operation';
    default: return String((step as { action?: string }).action ?? 'Step');
  }
}

function stepDetail(step: CopilotCommandStep): string | null {
  switch (step.action) {
    case 'create-branch': return step.checkout === false ? 'Creates the branch without switching' : 'Creates and switches to the new branch';
    case 'checkout-branch': return step.fromRemote ? 'Checks out a local tracking branch' : 'Switches to this local branch';
    case 'stage-files':
    case 'unstage-files':
    case 'discard-files': {
      const list = (step.paths ?? []).join(', ');
      if (step.action === 'discard-files') return `Permanent: ${list}${step.includeUntracked ? ' (untracked files deleted)' : ''}`;
      return list;
    }
    case 'commit': return step.description || null;
    case 'stash-push': return [step.message, step.includeUntracked === false ? 'tracked files only' : 'includes untracked files'].filter(Boolean).join(' · ');
    case 'stash-pop': return 'Applies the stash and removes it from the stash list';
    case 'pull': return `mode: ${step.mode ?? 'ff'}`;
    case 'fetch': return step.prune === false ? 'Fetches without pruning' : 'Prunes deleted remote branches';
    case 'push': return 'Pushes the current branch to its upstream / origin';
    case 'create-tag': return [step.annotated && !step.message ? 'annotated tag' : '', step.message].filter(Boolean).join(' · ') || null;
    case 'undo':
    case 'redo': return null;
    default: return null;
  }
}

function stepIcon(action: CopilotCommandStep['action']): ReactNode {
  switch (action) {
    case 'create-branch':
    case 'checkout-branch': return <GitBranch size={13} />;
    case 'stage-files':
    case 'unstage-files': return <FileDiff size={13} />;
    case 'discard-files': return <Trash2 size={13} />;
    case 'commit': return <GitCommitHorizontal size={13} />;
    case 'stash-push':
    case 'stash-pop': return <Archive size={13} />;
    case 'pull':
    case 'fetch': return <Download size={13} />;
    case 'push': return <Upload size={13} />;
    case 'create-tag': return <Tag size={13} />;
    case 'undo':
    case 'redo': return <Undo2 size={13} />;
    default: return <CircleDot size={13} />;
  }
}

function PlanStepRow({ step, index }: { step: CopilotCommandStep; index: number }) {
  const detail = stepDetail(step);
  return (
    <li className={`copilot-plan-step ${step.danger ? 'danger' : ''}`}>
      <span className="copilot-plan-step-ico">{stepIcon(step.action)}</span>
      <div className="copilot-plan-step-main">
        <div className="copilot-plan-step-title"><span className="copilot-plan-num">{index}.</span>{stepTitle(step)}{step.danger && <span className="badge red"><AlertTriangle size={10} /> Permanent</span>}</div>
        {detail && <div className="copilot-plan-step-detail">{detail}</div>}
        {step.explain && <div className="copilot-plan-step-explain">{step.explain}</div>}
      </div>
    </li>
  );
}

interface StageAction {
  label: string;
  icon: ReactNode;
  run: () => void | Promise<void>;
  disabled?: boolean;
  title?: string;
  accent?: boolean;
}

interface Stage {
  key: string;
  title: string;
  icon: ReactNode;
  status: string;
  tone: 'ok' | 'warn' | 'muted';
  actions: StageAction[];
}

export function AiCopilot({ repoPath, snap }: { repoPath: string; snap: RepoSnapshot }) {
  const s = useApp();
  const thread = s.copilotThreads[repoPath] ?? [];
  const [input, setInput] = useState('');
  const [command, setCommand] = useState('');
  const [localBusy, setLocalBusy] = useState('');
  const [planning, setPlanning] = useState(false);
  const [running, setRunning] = useState(false);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const doRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const sendChatRef = useRef<(text: string) => void>(() => {});
  const busy = Boolean(s.copilotBusy) || localBusy !== '' || planning || running;

  const ai = s.prefs.ai;
  const copilotRoute = ai.featureProviders?.['copilot'] || '';
  const effectiveId = copilotRoute && s.aiProviders.some((p) => p.id === copilotRoute && p.configured) ? copilotRoute : ai.activeProviderId;
  const provider = s.aiProviders.find((p) => p.id === effectiveId);
  const aiReady = Boolean(ai?.enabled && provider?.configured);

  const branchName = snap.head.branch ?? '';
  const currentLabel = branchName || (snap.head.type === 'detached' ? `detached @ ${shortSha(snap.head.sha)}` : 'unborn');
  const staged = useMemo(() => snap.files.filter((f) => f.staged || f.conflicted), [snap.files]);
  const conflicted = useMemo(() => snap.files.filter((f) => f.conflicted), [snap.files]);
  const dirty = snap.files.length > 0;

  const copy = async (text: string, label = 'Copied'): Promise<void> => {
    await window.atlas.app.clipboardWrite(text);
    useApp.getState().toast('success', label);
  };

  const sendChat = async (text: string): Promise<void> => {
    const question = text.trim();
    if (!question) return;
    if (useApp.getState().copilotBusy) return;
    if (!(await ensureAiReady())) return;
    if (!(await confirmAiSend('Send your question plus the current repository state (branch, changed files, recent commits and working diff) to your AI provider?', 'copilot-chat'))) return;
    const st = useApp.getState();
    const prev = (st.copilotThreads[repoPath] ?? []).filter((m) => !m.error);
    const userMsg: CopilotMessage = { id: uid(), role: 'user', text: question, ts: Date.now() };
    const withUser = [...prev, userMsg];
    st.setCopilotThread(repoPath, withUser);
    st.setCopilotBusy('Thinking');
    setInput('');
    try {
      const res = await window.atlas.ai.invoke('generate', {
        feature: 'copilot-chat', repoPath,
        payload: { question, messages: prev.slice(-12).map((m) => ({ role: m.role, content: m.text })) },
      });
      const latest = useApp.getState().copilotThreads[repoPath] ?? withUser;
      useApp.getState().setCopilotThread(repoPath, [...latest, { id: uid(), role: 'assistant', text: res.text, ts: Date.now(), model: res.model }]);
    } catch (err) {
      const latest = useApp.getState().copilotThreads[repoPath] ?? withUser;
      useApp.getState().setCopilotThread(repoPath, [...latest, { id: uid(), role: 'assistant', text: (err as { message?: string }).message ?? String(err), ts: Date.now(), error: true }]);
    } finally {
      useApp.getState().setCopilotBusy('');
    }
  };
  sendChatRef.current = (text: string) => { void sendChat(text); };

  useEffect(() => {
    const onFocus = (): void => {
      const tab = useApp.getState().copilotTab;
      window.setTimeout(() => {
        if (tab === 'ask') askRef.current?.focus();
        else if (tab === 'do') doRef.current?.focus();
      }, 40);
    };
    const onAsk = (e: Event): void => {
      const q = (e as CustomEvent<{ question?: string }>).detail?.question;
      if (q) sendChatRef.current(q);
    };
    window.addEventListener('atlas:copilot-focus', onFocus);
    window.addEventListener('atlas:copilot-ask', onAsk);
    return () => {
      window.removeEventListener('atlas:copilot-focus', onFocus);
      window.removeEventListener('atlas:copilot-ask', onAsk);
    };
  }, []);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, s.copilotBusy, s.copilotTab]);

  const draftCommit = async (): Promise<void> => {
    setLocalBusy('draft');
    try {
      await generateCommitMessageAction(repoPath, (summary, body) => {
        window.dispatchEvent(new CustomEvent('atlas:commit-draft', { detail: { repoPath, summary, body } }));
      });
    } finally { setLocalBusy(''); }
  };

  const requestPlan = async (text: string): Promise<void> => {
    const req = text.trim();
    if (!req || planning || running) return;
    setPlanning(true);
    try {
      const plan = await planCopilotCommand(req);
      if (plan) {
        useApp.getState().setCopilotPlan(plan);
        setCommand('');
      }
    } catch (err) {
      useApp.getState().toast('error', 'Could not plan that request', (err as { message?: string }).message ?? String(err));
    } finally { setPlanning(false); }
  };

  const runPlan = async (): Promise<void> => {
    const plan = useApp.getState().copilotPlan;
    if (!plan || running) return;
    const dangerSteps = plan.steps.filter((x) => x.danger);
    if (dangerSteps.length) {
      const ok = await useApp.getState().confirmDialog({
        title: 'Run plan with permanent steps?', danger: true, confirmLabel: `Run ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}`,
        message: `This plan includes ${dangerSteps.length} step(s) that permanently discard uncommitted changes. Discarded changes are not recoverable by Git.`,
        details: dangerSteps.map((d) => `${d.action}: ${(d.paths ?? []).join(', ')}`),
        onConfirm: async () => {},
      });
      if (!ok) return;
    }
    setRunning(true);
    try {
      const res = await executeCopilotPlan(repoPath, plan);
      const st = useApp.getState();
      st.setCopilotPlan(null);
      if (res.ok) {
        st.toast('success', `Plan complete: ${res.completed} step${res.completed === 1 ? '' : 's'} run`, plan.summary);
      } else {
        st.toast('error', `Plan stopped after ${res.completed} of ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}`, res.error ?? 'The Git operation failed.');
      }
      void st.refreshRepo(repoPath).then(() => st.fetchGraph(repoPath));
    } finally { setRunning(false); }
  };

  const baseTarget = useMemo(() => {
    const upstream = snap.head.upstream ?? '';
    if (upstream) return upstream.replace(/^[^/]+\//, '');
    const cand = snap.branches.find((b) => !b.isRemote && b.name !== branchName && (b.name === 'main' || b.name === 'master'));
    if (cand) return cand.name;
    const remoteCand = snap.branches.find((b) => b.isRemote && b.name !== branchName && (b.name.endsWith('/main') || b.name.endsWith('/master')));
    return remoteCand ? remoteCand.name.replace(/^[^/]+\//, '') : 'main';
  }, [snap.head.upstream, snap.branches, branchName]);

  const stages: Stage[] = [
    {
      key: 'plan', title: 'Plan', icon: <Lightbulb size={14} />, tone: 'ok',
      status: `${snap.ahead} ahead · ${snap.behind} behind`,
      actions: [
        { label: 'Project brief', icon: <Sparkles size={12} />, run: repoBriefAction, accent: true, title: 'Where am I, what needs attention, and what should I do next?' },
        { label: 'Standup summary', icon: <FileText size={12} />, run: () => standupSummaryAction(), title: 'Draft a status update from recent commits and in-progress work' },
        { label: 'Generate .gitignore', icon: <FilePlus2 size={12} />, run: generateGitignoreAction, title: 'Detect the project stack and draft a .gitignore' },
      ],
    },
    {
      key: 'branch', title: 'Branch', icon: <GitBranch size={14} />, tone: 'ok',
      status: currentLabel,
      actions: [
        { label: 'Suggest branch name', icon: <Sparkles size={12} />, run: () => suggestBranchNameAction(snap.head.sha), accent: true, title: 'Describe the work or use current changes to get a clean branch name' },
        { label: 'Summarize branch', icon: <FileText size={12} />, run: () => void explainAction('explain-branch', { branch: branchName, base: snap.head.upstream ?? '' }, `Summarize branch ${branchName}`), disabled: !branchName, title: 'Summarize what this branch changes relative to its base' },
      ],
    },
    {
      key: 'changes', title: 'Changes', icon: <FileDiff size={14} />, tone: dirty ? 'warn' : 'muted',
      status: dirty ? `${snap.files.length} changed` : 'Clean',
      actions: [
        { label: 'Summarize uncommitted changes', icon: <Sparkles size={12} />, run: () => void explainAction('explain-working', {}, 'Summarize uncommitted changes'), disabled: !dirty, accent: true, title: 'Summarize your uncommitted changes and anything unfinished' },
        { label: 'Plan commits', icon: <ListChecks size={12} />, run: composeCommitsAction, disabled: !dirty, title: 'Split working changes into logical commits for review' },
        { label: 'Draft stash message', icon: <Archive size={12} />, run: stashWithAiMessageAction, disabled: !dirty, title: 'Draft a stash message, review it, then stash with real Git' },
      ],
    },
    {
      key: 'review', title: 'Review', icon: <ShieldCheck size={14} />, tone: staged.length ? 'ok' : dirty ? 'warn' : 'muted',
      status: staged.length ? `${staged.length} staged` : dirty ? 'Nothing staged' : 'Clean',
      actions: [
        { label: 'Review staged changes', icon: <Sparkles size={12} />, run: preCommitReviewAction, disabled: !staged.length, accent: true, title: 'Pre-commit review: verdict, findings, suggested tests and commit message hint' },
        { label: 'Review all working changes', icon: <FileDiff size={12} />, run: () => void explainAction('code-review', {}, 'AI review of working changes'), disabled: !dirty, title: 'Senior code review of the full working diff' },
        { label: 'Review before push', icon: <Upload size={12} />, run: prePushReviewAction, disabled: !branchName, title: 'Review commits and diff that will be pushed' },
        ...(conflicted.length ? [{ label: `Open Merge Tool (${conflicted.length})`, icon: <AlertTriangle size={12} />, run: () => s.openConflict(repoPath, conflicted[0].path), title: 'Resolve conflicts with the Merge Tool' }] : []),
      ],
    },
    {
      key: 'commit', title: 'Commit', icon: <GitCommitHorizontal size={14} />, tone: staged.length ? 'ok' : 'muted',
      status: staged.length ? `${staged.length} ready` : 'Stage changes first',
      actions: [
        { label: localBusy === 'draft' ? 'Drafting…' : 'Draft commit message', icon: localBusy === 'draft' ? <Spinner size={12} /> : <Sparkles size={12} />, run: draftCommit, disabled: !staged.length || localBusy !== '', accent: true, title: 'Draft a commit message from the staged diff and fill the composer' },
        { label: 'Summarize latest commit', icon: <GitCommitHorizontal size={12} />, run: () => void explainAction('explain-commit', { sha: snap.head.sha ?? '' }, `Summarize commit ${shortSha(snap.head.sha)}`), disabled: !snap.head.sha, title: 'Summarize the latest commit and its risks' },
      ],
    },
    {
      key: 'deliver', title: 'Deliver', icon: <Rocket size={14} />, tone: snap.ahead > 0 ? 'warn' : 'ok',
      status: snap.head.upstream ? (snap.ahead > 0 ? `${snap.ahead} to push` : 'In sync with upstream') : snap.remotes.length ? 'No upstream set' : 'No remote',
      actions: [
        { label: 'Prepare Pull Request', icon: <GitPullRequest size={12} />, run: () => s.openCustomModal('pr-create', { repoPath, sourceBranch: branchName, targetBranch: baseTarget }), accent: true, title: 'Open the PR dialog prefilled with this branch; AI can draft the title and description' },
        { label: 'Generate changelog', icon: <Tag size={12} />, run: changelogAction, disabled: !snap.head.sha, title: 'Generate Markdown release notes from a commit range' },
      ],
    },
  ];

  const renderProviderNote = (): ReactNode => (
    !aiReady ? (
      <div className="copilot-setup-note">
        <Info size={14} />
        <div className="grow">
          <b>Bring your own AI key</b>
          <p>Add an OpenAI-compatible, Anthropic, Azure or local Ollama provider to unlock Atlas AI. No AtlasGit account is needed.</p>
        </div>
        <button className="btn primary sm" onClick={() => { s.setPreferencesOpen(true, 'AI'); s.requestAiSetup(); }}>Set up AI</button>
      </div>
    ) : null
  );

  const renderGuide = (): ReactNode => (
    <div className="copilot-guide">
      <div className="copilot-context">
        <div className="copilot-context-row">
          <span className="copilot-ctx-chip"><GitBranch size={12} /> {currentLabel}</span>
          {snap.head.upstream && <span className="copilot-ctx-chip muted">→ {snap.head.upstream}</span>}
          {snap.ahead > 0 && <span className="copilot-ctx-chip ok">↑{snap.ahead}</span>}
          {snap.behind > 0 && <span className="copilot-ctx-chip warn">↓{snap.behind}</span>}
          <span className={`copilot-ctx-chip ${dirty ? 'warn' : 'ok'}`}>{dirty ? `${snap.files.length} changed` : 'Clean tree'}</span>
          {snap.stashes.length > 0 && <span className="copilot-ctx-chip muted"><Archive size={11} /> {snap.stashes.length}</span>}
          {snap.operation.kind && <span className="copilot-ctx-chip danger"><AlertTriangle size={11} /> {snap.operation.kind}</span>}
        </div>
      </div>
      {renderProviderNote()}
      {s.copilotBusy && (
        <div className="copilot-busy-card"><Spinner size={13} /><span><b>{s.copilotBusy}</b> — asking {provider?.label ?? 'your AI provider'}…</span></div>
      )}
      {s.copilotResult && (
        <div className="copilot-result-card">
          <div className="copilot-result-head">
            <span className="copilot-result-ico"><Sparkles size={13} /></span>
            <div className="grow"><b>{s.copilotResult.title}</b><span className="copilot-result-meta">{s.copilotResult.model ? `${s.copilotResult.model} · ` : ''}{new Date(s.copilotResult.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
            <button className="icon-btn xs" title="Copy result" onClick={() => void copy(s.copilotResult!.text, 'Copied Atlas AI result')}><Copy size={12} /></button>
            <button className="icon-btn xs" title="Dismiss result" onClick={() => s.setCopilotResult(null)}><X size={12} /></button>
          </div>
          <pre className="copilot-result-text">{s.copilotResult.text}</pre>
        </div>
      )}
      <div className="copilot-stages">
        {stages.map((st, i) => (
          <div key={st.key} className="copilot-stage">
            <div className="copilot-stage-rail">
              <span className={`copilot-stage-dot ${st.tone}`}>{st.icon}</span>
              {i < stages.length - 1 && <span className="copilot-stage-line" />}
            </div>
            <div className="copilot-stage-body">
              <div className="copilot-stage-head">
                <span className="copilot-stage-title">{st.title}</span>
                <span className={`copilot-stage-status ${st.tone}`}>{st.status}</span>
              </div>
              <div className="copilot-stage-actions">
                {st.actions.map((a) => (
                  <button
                    key={a.label}
                    className={`copilot-action ${a.accent ? 'accent' : ''}`}
                    disabled={Boolean(a.disabled) || busy}
                    title={a.title ?? a.label}
                    onClick={() => void a.run()}
                  >
                    {a.icon}<span>{a.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="copilot-guide-foot">
        <Sparkles size={12} />
        <span>AI only proposes text or a reviewable plan. AtlasGit runs real Git commands only after you approve.</span>
      </div>
    </div>
  );

  const renderAsk = (): ReactNode => (
    <div className="copilot-chat">
      <div className="copilot-chat-scroll" ref={threadRef}>
        {thread.length === 0 && (
          <div className="copilot-welcome">
            <div className="copilot-welcome-ico"><Sparkles size={18} /></div>
            <b>Ask about this repository</b>
            <p>Atlas AI sees your current branch, changed files, recent commits and working diff. Answers are advisory — chat never changes files or history.</p>
            <div className="copilot-chips">
              {CHAT_PROMPTS.map((p) => (
                <button key={p} className="copilot-chip" disabled={Boolean(s.copilotBusy)} onClick={() => void sendChat(p)}>{p}</button>
              ))}
            </div>
          </div>
        )}
        {thread.map((m) => (
          <div key={m.id} className={`copilot-msg ${m.role} ${m.error ? 'error' : ''}`}>
            <div className="copilot-msg-head">
              {m.role === 'assistant' ? <><Sparkles size={11} /> Atlas AI{m.model ? ` · ${m.model}` : ''}</> : 'You'}
              {m.role === 'assistant' && !m.error && <button className="copilot-copy" title="Copy reply" onClick={() => void copy(m.text, 'Copied reply')}><Copy size={11} /></button>}
            </div>
            <div className="copilot-msg-body">{m.text}</div>
          </div>
        ))}
        {s.copilotBusy === 'Thinking' && <div className="copilot-thinking"><Spinner size={12} /> Atlas AI is thinking…</div>}
      </div>
      <div className="copilot-composer">
        <textarea
          ref={askRef}
          className="copilot-textarea"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat(input); } }}
          placeholder="Ask about branches, commits, diffs or what to do next…"
          aria-label="Ask Atlas AI"
        />
        <div className="copilot-composer-foot">
          <span className="copilot-hint">Shares repo state + working diff (with confirmation)</span>
          <button className="btn primary sm" disabled={!input.trim() || Boolean(s.copilotBusy)} onClick={() => void sendChat(input)}>
            {s.copilotBusy === 'Thinking' ? <Spinner size={12} /> : <Send size={12} />} Send
          </button>
        </div>
      </div>
    </div>
  );

  const renderDo = (): ReactNode => (
    <div className="copilot-do">
      <div className="copilot-do-intro">
        <div className="copilot-welcome-ico"><Wand2 size={16} /></div>
        <div>
          <b>Tell Atlas AI what to do</b>
          <p>Describe a Git task in plain English. Atlas AI turns it into a step-by-step plan using real branch and file names. Nothing runs until you approve.</p>
        </div>
      </div>
      {renderProviderNote()}
      {!s.copilotPlan && !planning && !running && (
        <div className="copilot-chips">
          {DO_EXAMPLES.map((ex) => (
            <button key={ex} className="copilot-chip" disabled={busy} onClick={() => void requestPlan(ex)}>{ex}</button>
          ))}
        </div>
      )}
      {planning && <div className="copilot-busy-card"><Spinner size={13} /><span><b>Planning</b> — asking {provider?.label ?? 'your AI provider'} for a safe Git plan…</span></div>}
      {s.copilotPlan && (
        <div className="copilot-plan">
          <div className="copilot-plan-head">
            <div className="grow">
              <span className="copilot-plan-kicker">Proposed plan{s.copilotPlan.model ? ` · ${s.copilotPlan.model}` : ''}</span>
              <b>{s.copilotPlan.summary}</b>
            </div>
            <button className="icon-btn xs" title="Discard plan" disabled={running} onClick={() => s.setCopilotPlan(null)}><X size={13} /></button>
          </div>
          <div className="copilot-plan-req">“{s.copilotPlan.request}”</div>
          <ol className="copilot-plan-steps">
            {s.copilotPlan.steps.map((step, i) => <PlanStepRow key={`${step.action}-${i}`} step={step} index={i + 1} />)}
          </ol>
          <div className="copilot-plan-actions">
            <span className="copilot-hint"><Check size={11} /> Validated against your real repo state</span>
            <button className="btn sm" disabled={running} onClick={() => s.setCopilotPlan(null)}>Discard</button>
            <button className="btn primary sm" disabled={running} onClick={() => void runPlan()}>
              {running ? <Spinner size={12} /> : <Play size={12} />} {running ? 'Running plan…' : `Approve & Run ${s.copilotPlan.steps.length} Step${s.copilotPlan.steps.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      )}
      {running && <div className="copilot-busy-card"><Spinner size={13} /><span><b>Running plan</b> — executing approved steps with real Git…</span></div>}
      <div className="copilot-composer">
        <textarea
          ref={doRef}
          className="copilot-textarea"
          rows={2}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void requestPlan(command); } }}
          placeholder="e.g. Create a branch for the login fix, stage my changes and commit them"
          aria-label="Describe a Git task"
        />
        <div className="copilot-composer-foot">
          <span className="copilot-hint">AI proposes · you approve · Git executes</span>
          <button className="btn primary sm" disabled={!command.trim() || planning || running} onClick={() => void requestPlan(command)}>
            {planning ? <Spinner size={12} /> : <Wand2 size={12} />} Plan it
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <aside className="ai-copilot" aria-label="Atlas AI">
      <div className="copilot-head">
        <div className="copilot-brand">
          <span className="copilot-logo"><Sparkles size={15} /></span>
          <div className="copilot-brand-text">
            <b>Atlas AI</b>
            <span className={`copilot-provider ${aiReady ? 'ready' : 'off'}`}>{aiReady ? `${provider?.label} · ${provider?.model}` : 'No provider configured'}</span>
          </div>
        </div>
        <div className="copilot-head-actions">
          <button className="icon-btn sm" title="Open AI preferences" onClick={() => s.setPreferencesOpen(true, 'AI')}><ShieldCheck size={14} /></button>
          <button className="icon-btn sm" title="Close Copilot" onClick={() => s.closeCopilot()}><X size={15} /></button>
        </div>
      </div>
      <div className="copilot-tabs" role="tablist">
        {([
          ['guide', 'Lifecycle', <ListChecks size={13} key="i" />],
          ['ask', 'Ask AI', <MessageSquare size={13} key="i" />],
          ['do', 'Do it', <Wand2 size={13} key="i" />],
        ] as const).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={s.copilotTab === id} className={`copilot-tab ${s.copilotTab === id ? 'active' : ''}`} onClick={() => s.setCopilotTab(id)}>
            {icon}<span>{label}</span>
            {id === 'ask' && thread.length > 0 && <span className="copilot-tab-dot" />}
            {id === 'do' && s.copilotPlan && <span className="copilot-tab-dot" />}
          </button>
        ))}
      </div>
      <div className="copilot-content">
        {s.copilotTab === 'guide' && renderGuide()}
        {s.copilotTab === 'ask' && renderAsk()}
        {s.copilotTab === 'do' && renderDo()}
      </div>
    </aside>
  );
}
