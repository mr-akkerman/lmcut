import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buttonVariants } from '../components/ui/button';

// Application chrome uses the radius role ladder (8 / 12 / 14px) and sets
// headings, tabs, menus and buttons in --font-sans normal case
// (docs/ui-tokens.md). --font-display (with uppercase and --display-tracking)
// belongs solely to the LMCut wordmark.

const root = fileURLToPath(new URL('..', import.meta.url));

// Authored render content keeps its own typography rules
// (matches uiTypography.test.ts).
const EXCEPTIONS = new Set([
  'render/sprite/TextSprite.ts',
  'render/motifs/newDraftSource.ts',
]);

// Existing LMCut wordmark selectors; future wordmark rules naming `wordmark`
// in every branch are also permitted.
const WORDMARK_SELECTORS = new Set([
  'styles/app.css::.app-header h1',
  'styles/startup.css::.splash-wordmark',
  'styles/startup.css::.startup-titlebar-wordmark',
  'styles/startup.css::.startup-header h1',
]);

function sources(pattern: RegExp): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { visit(path); continue; }
      const name = relative(root, path).replaceAll('\\', '/');
      if (pattern.test(name) && !/\.(test|spec|generated)\./.test(name) && !EXCEPTIONS.has(name)) {
        out.push({ name, text: readFileSync(path, 'utf8') });
      }
    }
  };
  visit(root);
  return out;
}

/** Comment bodies blanked out, line structure kept. */
const stripCssComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));

interface CssDeclaration {
  selector: string;
  property: string;
  value: string;
  line: number;
}

/** Flat list of property declarations tagged with their innermost selector. */
function cssDeclarations(text: string): CssDeclaration[] {
  const clean = stripCssComments(text);
  const out: CssDeclaration[] = [];
  const stack: string[] = [];
  let buf = '';
  let bufStartLine = 1;
  let line = 1;
  let quote: '"' | "'" | null = null;
  let parenDepth = 0;

  const flush = () => {
    const colon = buf.indexOf(':');
    if (colon > 0 && stack.length > 0) {
      out.push({
        selector: stack[stack.length - 1] ?? '',
        property: buf.slice(0, colon).trim().toLowerCase(),
        value: buf.slice(colon + 1).trim(),
        line: bufStartLine,
      });
    }
    buf = '';
  };

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean.charAt(i);
    if (ch === '\n') line += 1;

    if (quote !== null) {
      if (buf.trim() === '') bufStartLine = line;
      buf += ch;
      if (ch === '\\' && i + 1 < clean.length) {
        const next = clean.charAt(i + 1);
        if (next === '\n') line += 1;
        buf += next;
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (buf.trim() === '') bufStartLine = line;
      quote = ch;
      buf += ch;
      continue;
    }

    if (ch === '(') {
      parenDepth += 1;
      if (buf.trim() === '') bufStartLine = line;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      buf += ch;
      continue;
    }

    if (ch === '{' && parenDepth === 0) {
      stack.push(buf.replace(/\s+/g, ' ').trim());
      buf = '';
      continue;
    }
    if (ch === ';' && parenDepth === 0) {
      flush();
      continue;
    }
    if (ch === '}' && parenDepth === 0) {
      flush();
      stack.pop();
      continue;
    }

    if (buf.trim() === '' && !/\s/.test(ch)) bufStartLine = line;
    buf += ch;
  }

  return out;
}

function isWordmarkSelector(file: string, selector: string): boolean {
  if (WORDMARK_SELECTORS.has(`${file}::${selector}`)) return true;
  return selector
    .split(',')
    .every((part) => /\bwordmark\b/i.test(part));
}

interface StringSpan {
  value: string;
  line: number;
}

const isIdentChar = (ch: string): boolean => /[A-Za-z0-9_$]/.test(ch);

/** Blank out TS/TSX comment bodies while keeping string literals and line numbers intact. */
function stripTsComments(text: string): string {
  const len = text.length;
  let out = '';
  let i = 0;
  while (i < len) {
    const ch = text.charAt(i);
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const c = text.charAt(i);
        if (c === '\n') break;
        if (c === '\\' && i + 1 < len) {
          out += c + text.charAt(i + 1);
          i += 2;
          continue;
        }
        out += c;
        i += 1;
        if (c === quote) break;
      }
      continue;
    }
    if (ch === '`') {
      out += ch;
      i += 1;
      while (i < len) {
        const c = text.charAt(i);
        if (c === '\\' && i + 1 < len) {
          out += c + text.charAt(i + 1);
          i += 2;
          continue;
        }
        out += c;
        i += 1;
        if (c === '`') break;
      }
      continue;
    }
    if (ch === '/' && text.charAt(i + 1) === '/') {
      out += '  ';
      i += 2;
      while (i < len && text.charAt(i) !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text.charAt(i + 1) === '*') {
      out += '  ';
      i += 2;
      while (i < len && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
        out += text.charAt(i) === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i + 1 < len) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * String literals and static template chunks inside `className=...`,
 * `*ClassName=...`, `cn(...)`, `cva(...)` and `clsx(...)` expressions.
 * Identifiers outside quotes are ignored so a variable named `uppercase` is not flagged.
 */
function extractClassExpressionLiterals(text: string): StringSpan[] {
  const out: StringSpan[] = [];
  const len = text.length;
  let i = 0;
  let line = 1;

  const skipWsAndComments = (): void => {
    while (i < len) {
      const ch = text.charAt(i);
      if (ch === '\n') { line += 1; i += 1; continue; }
      if (/\s/.test(ch)) { i += 1; continue; }
      if (ch === '/' && text.charAt(i + 1) === '/') {
        i += 2;
        while (i < len && text.charAt(i) !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && text.charAt(i + 1) === '*') {
        i += 2;
        while (i < len && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
          if (text.charAt(i) === '\n') line += 1;
          i += 1;
        }
        i = Math.min(len, i + 2);
        continue;
      }
      break;
    }
  };

  const readQuoted = (quote: '"' | "'"): StringSpan => {
    const startLine = line;
    i += 1;
    let value = '';
    while (i < len) {
      const ch = text.charAt(i);
      if (ch === '\n') break;
      if (ch === '\\' && i + 1 < len) {
        const next = text.charAt(i + 1);
        if (next === '\n') line += 1;
        value += ch + next;
        i += 2;
        continue;
      }
      if (ch === quote) { i += 1; break; }
      value += ch;
      i += 1;
    }
    return { value, line: startLine };
  };

  const readTemplate = (collect: boolean): void => {
    i += 1;
    let chunk = '';
    let chunkLine = line;
    const flush = (): void => {
      if (collect && chunk.length > 0) out.push({ value: chunk, line: chunkLine });
      chunk = '';
    };
    while (i < len) {
      const ch = text.charAt(i);
      if (ch === '\\' && i + 1 < len) {
        const next = text.charAt(i + 1);
        if (next === '\n') line += 1;
        chunk += ch + next;
        i += 2;
        continue;
      }
      if (ch === '$' && text.charAt(i + 1) === '{') {
        flush();
        i += 2;
        scanBalanced('{', '}', collect);
        chunkLine = line;
        continue;
      }
      if (ch === '`') {
        flush();
        i += 1;
        return;
      }
      if (ch === '\n') line += 1;
      chunk += ch;
      i += 1;
    }
    flush();
  };

  const scanBalanced = (open: '{' | '(', close: '}' | ')', collect: boolean): void => {
    let depth = 1;
    while (i < len && depth > 0) {
      const ch = text.charAt(i);
      if (ch === '\n') { line += 1; i += 1; continue; }
      if (ch === '/' && text.charAt(i + 1) === '/') {
        i += 2;
        while (i < len && text.charAt(i) !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && text.charAt(i + 1) === '*') {
        i += 2;
        while (i < len && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
          if (text.charAt(i) === '\n') line += 1;
          i += 1;
        }
        i = Math.min(len, i + 2);
        continue;
      }
      if (ch === '"' || ch === "'") {
        const span = readQuoted(ch);
        if (collect) out.push(span);
        continue;
      }
      if (ch === '`') {
        readTemplate(collect);
        continue;
      }
      if (ch === open) { depth += 1; i += 1; continue; }
      if (ch === close) { depth -= 1; i += 1; continue; }
      i += 1;
    }
  };

  while (i < len) {
    const ch = text.charAt(i);
    if (ch === '\n') { line += 1; i += 1; continue; }
    if (ch === '/' && text.charAt(i + 1) === '/') {
      i += 2;
      while (i < len && text.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && text.charAt(i + 1) === '*') {
      i += 2;
      while (i < len && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
        if (text.charAt(i) === '\n') line += 1;
        i += 1;
      }
      i = Math.min(len, i + 2);
      continue;
    }
    if (ch === '"' || ch === "'") {
      readQuoted(ch);
      continue;
    }
    if (ch === '`') {
      readTemplate(false);
      continue;
    }
    if (isIdentChar(ch)) {
      const start = i;
      while (i < len && isIdentChar(text.charAt(i))) i += 1;
      const ident = text.slice(start, i);
      if (ident === 'className' || ident.endsWith('ClassName')) {
        skipWsAndComments();
        if (text.charAt(i) === '=') {
          i += 1;
          skipWsAndComments();
          const next = text.charAt(i);
          if (next === '"' || next === "'") {
            out.push(readQuoted(next));
          } else if (next === '{') {
            i += 1;
            scanBalanced('{', '}', true);
          }
        }
      } else if (ident === 'cn' || ident === 'cva' || ident === 'clsx') {
        skipWsAndComments();
        if (text.charAt(i) === '(') {
          i += 1;
          scanBalanced('(', ')', true);
        }
      }
      continue;
    }
    i += 1;
  }

  return out;
}

const DISPLAY_TOKEN =
  /\bvar\(--(?:font-display|display-tracking)\)|(?:font-\(family-name:--font-display\)|tracking-\(--display-tracking\))|textTransform\s*:\s*['"]uppercase['"]/;
const FONT_DISPLAY_CLASS = /(?:^|[\s"'`:!])font-display(?=$|[\s"'`])/;
const FORBIDDEN_CLASS_TOKEN = /(?:^|[\s:!])(?:font-display|uppercase)(?=$|\s)/;
const TAILWIND_UTILITY =
  /(?:^|[\s"'`])(?:flex|inline-flex|grid|text-|font-|tracking-|px-|py-|rounded|items-|gap-|truncate|shrink-)/;
const QUOTED_LITERAL = /"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/g;

function findComponentTokenViolations(name: string, text: string): string[] {
  const rawLines = text.split('\n');
  const cleanLines = stripTsComments(text).split('\n');
  const violations = new Map<number, string>();
  const record = (lineNum: number): void => {
    if (!violations.has(lineNum)) {
      violations.set(lineNum, `${name}:${lineNum}: ${(rawLines[lineNum - 1] ?? '').trim()}`);
    }
  };

  cleanLines.forEach((line, index) => {
    if (DISPLAY_TOKEN.test(line)) {
      record(index + 1);
      return;
    }
    for (const [literal] of line.matchAll(QUOTED_LITERAL)) {
      if (FONT_DISPLAY_CLASS.test(literal)) {
        record(index + 1);
        return;
      }
      if (
        name.endsWith('.tsx') &&
        /(?:^|[\s"'`:!])uppercase(?=$|[\s"'`])/.test(literal) &&
        TAILWIND_UTILITY.test(literal)
      ) {
        record(index + 1);
        return;
      }
    }
  });

  for (const span of extractClassExpressionLiterals(text)) {
    if (FORBIDDEN_CLASS_TOKEN.test(span.value)) {
      record(span.line);
    }
  }

  return [...violations.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, entry]) => entry);
}

const BUTTON_VARIANTS = ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const;
const BUTTON_SIZES = ['default', 'sm', 'xs', 'lg', 'icon', 'icon-sm', 'icon-xs'] as const;

describe('UI design tokens: radii and display typography', () => {
  it('defines radius role tokens as 8 / 12 / 14px in app.css', () => {
    const appCss = readFileSync(join(root, 'app.css'), 'utf8');
    const radius = new Map(
      cssDeclarations(appCss)
        .filter((d) => d.selector === '.dark' && d.property.startsWith('--radius-'))
        .map((d) => [d.property, d.value]),
    );
    expect(radius.get('--radius-control')).toBe('8px');
    expect(radius.get('--radius-card')).toBe('12px');
    expect(radius.get('--radius-panel')).toBe('14px');
  });

  it('sets shared buttons in normal-case system sans with --radius-control', () => {
    for (const variant of BUTTON_VARIANTS) {
      for (const size of BUTTON_SIZES) {
        const classes = buttonVariants({ variant, size });
        expect(classes).toContain('rounded-(--radius-control)');
        expect(classes).not.toMatch(/rounded-\[\d+px\]/);
        expect(classes).not.toContain('--font-display');
        expect(classes).not.toMatch(/(?:^|\s|:|!)font-display(?:\s|$)/);
        expect(classes).not.toContain('--display-tracking');
        expect(classes).not.toMatch(/(?:^|\s|:|!)uppercase(?:\s|$)/);
      }
    }
  });

  it('restricts --font-display, --display-tracking and uppercase CSS to the LMCut wordmark', () => {
    const violations: string[] = [];
    for (const { name, text } of sources(/\.css$/)) {
      for (const decl of cssDeclarations(text)) {
        if (isWordmarkSelector(name, decl.selector)) continue;
        const usesDisplayToken = /\bvar\(--(?:font-display|display-tracking)\)/.test(decl.value);
        const usesUppercase = decl.property === 'text-transform' && /\buppercase\b/i.test(decl.value);
        if (usesDisplayToken || usesUppercase) {
          violations.push(`${name}:${decl.line} (${decl.selector}): ${decl.property}: ${decl.value}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps --font-display, font-display and uppercase classes out of application components', () => {
    const violations: string[] = [];
    for (const { name, text } of sources(/\.tsx?$/)) {
      violations.push(...findComponentTokenViolations(name, text));
    }
    expect(violations).toEqual([]);
  });

  it('detects font-display and uppercase inside className, cn and cva expressions', () => {
    const offending = [
      'const a = <div className="font-display" />;',
      'const b = <div className={cn("font-display", extra)} />;',
      'const c = <div className={cn("uppercase", extra)} />;',
      'const d = <div className={active ? "uppercase" : ""} />;',
      'const e = cva(\n  "inline-flex",\n  { variants: { tone: { loud: "hover:uppercase" } } }\n);',
    ].join('\n');
    const hits = findComponentTokenViolations('Sample.tsx', offending);
    expect(hits).toHaveLength(5);

    const benign = [
      '// className="uppercase" font-display',
      'const label = "Press Shift for uppercase";',
      'const ok = <div className={uppercase ? "text-sm" : "text-xs"} />;',
    ].join('\n');
    expect(findComponentTokenViolations('Benign.tsx', benign)).toEqual([]);
  });
});
