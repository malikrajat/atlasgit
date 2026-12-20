import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentUnit } from '@codemirror/language';
import { basicSetup } from 'codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { python } from '@codemirror/lang-python';
import type { Extension } from '@codemirror/state';

function languageExtension(language: string): Extension[] {
  switch (language) {
    case 'typescript': return [javascript({ typescript: true })];
    case 'tsx': return [javascript({ typescript: true, jsx: true })];
    case 'javascript': return [javascript()];
    case 'jsx': return [javascript({ jsx: true })];
    case 'json': return [json()];
    case 'markdown': return [markdown()];
    case 'css': return [css()];
    case 'html': case 'xml': case 'markup': return [html()];
    case 'python': return [python()];
    default: return [];
  }
}

const atlasTheme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--bg-app)', height: '100%' },
  '.cm-content': { caretColor: 'var(--accent)', fontFamily: 'var(--font-mono)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--bg-selected)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-panel)', color: 'var(--text-4)', border: 'none', borderRight: '1px solid var(--border-soft)' },
  '.cm-activeLine': { backgroundColor: 'var(--bg-hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--bg-hover)', color: 'var(--text-2)' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-elev)', border: '1px solid var(--border-strong)', color: 'var(--text)' },
  '.cm-panels': { backgroundColor: 'var(--bg-panel)', color: 'var(--text)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(246, 196, 83, 0.28)' },
});

export function CodeEditor(props: {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  autoFocus?: boolean;
  tabSize?: number;
  insertSpaces?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(props.onChange);
  const onSaveRef = useRef(props.onSave);
  const lastEmitted = useRef<string>(props.value);
  const readOnlyRef = useRef(Boolean(props.readOnly));
  onChangeRef.current = props.onChange;
  onSaveRef.current = props.onSave;
  readOnlyRef.current = Boolean(props.readOnly);

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: props.value,
        extensions: [
          basicSetup,
          ...languageExtension(props.language),
          atlasTheme,
          EditorState.tabSize.of(props.tabSize ?? 2),
          indentUnit.of(props.insertSpaces === false ? '\t' : ' '.repeat(Math.max(1, props.tabSize ?? 2))),
          EditorView.lineWrapping,
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { onSaveRef.current?.(); return true; } }]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              const text = u.state.doc.toString();
              lastEmitted.current = text;
              onChangeRef.current?.(text);
            }
          }),
          EditorState.readOnly.of(Boolean(props.readOnly)),
          EditorView.editable.of(!props.readOnly),
        ],
      }),
    });
    viewRef.current = view;
    let focusTimer = 0;
    if (props.autoFocus) focusTimer = window.setTimeout(() => { if (viewRef.current === view) view.focus(); }, 50);
    return () => { window.clearTimeout(focusTimer); view.destroy(); viewRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    if (props.value !== cur && props.value !== lastEmitted.current) {
      lastEmitted.current = props.value;
      view.dispatch({ changes: { from: 0, to: cur.length, insert: props.value } });
    }
  }, [props.value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: [] });
  }, [props.readOnly]);

  return <div ref={hostRef} className="code-editor-wrap" />;
}
