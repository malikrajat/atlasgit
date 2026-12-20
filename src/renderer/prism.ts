import Prism from 'prismjs';
import markup from 'prismjs/components/prism-markup';
import css from 'prismjs/components/prism-css';
import clike from 'prismjs/components/prism-clike';
import javascript from 'prismjs/components/prism-javascript';
import jsx from 'prismjs/components/prism-jsx';
import typescript from 'prismjs/components/prism-typescript';
import tsx from 'prismjs/components/prism-tsx';
import json from 'prismjs/components/prism-json';
import markdown from 'prismjs/components/prism-markdown';
import python from 'prismjs/components/prism-python';
import java from 'prismjs/components/prism-java';
import c from 'prismjs/components/prism-c';
import markupTemplating from 'prismjs/components/prism-markup-templating';
import csharp from 'prismjs/components/prism-csharp';
import cpp from 'prismjs/components/prism-cpp';
import rust from 'prismjs/components/prism-rust';
import go from 'prismjs/components/prism-go';
import bash from 'prismjs/components/prism-bash';
import yaml from 'prismjs/components/prism-yaml';
import sql from 'prismjs/components/prism-sql';
import powershell from 'prismjs/components/prism-powershell';
import kotlin from 'prismjs/components/prism-kotlin';
import ruby from 'prismjs/components/prism-ruby';
import php from 'prismjs/components/prism-php';
import swift from 'prismjs/components/prism-swift';
import ini from 'prismjs/components/prism-ini';

// Language grammars depend on each other (for example TypeScript extends
// JavaScript and TSX extends JSX + TypeScript), so register them in order.
const GRAMMARS = [
  markup, css, clike, javascript, jsx, typescript, tsx, json,
  yaml, markdown, python, java, c, markupTemplating, csharp, cpp,
  rust, go, bash, powershell, sql, kotlin, ruby, php, swift, ini,
];
for (const register of GRAMMARS) register(Prism);

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const LANG_ALIASES: Record<string, string> = {
  plain: 'plain', text: 'plain', typescript: 'typescript', tsx: 'tsx', javascript: 'javascript', jsx: 'jsx', json: 'json',
  markdown: 'markdown', css: 'css', markup: 'markup', html: 'markup', xml: 'markup', python: 'python', java: 'java',
  kotlin: 'kotlin', rust: 'rust', go: 'go', csharp: 'csharp', cpp: 'cpp', c: 'c', yaml: 'yaml', bash: 'bash', powershell: 'powershell',
  sql: 'sql', toml: 'ini', ini: 'ini', ruby: 'ruby', php: 'php', swift: 'swift',
};

export function highlightCode(code: string, lang: string): string {
  const key = LANG_ALIASES[lang] ?? lang;
  if (key === 'plain') return escapeHtml(code);
  try {
    const grammar = Prism.languages[key] ?? Prism.languages.javascript;
    if (!grammar) return escapeHtml(code);
    return Prism.highlight(code, grammar, key);
  } catch {
    return escapeHtml(code);
  }
}
