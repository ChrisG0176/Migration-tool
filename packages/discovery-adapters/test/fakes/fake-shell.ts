/**
 * A deliberately small POSIX-shell interpreter for FakeSshHost in `shell: 'interpret'` mode (M2).
 *
 * The Linux inventory adapter batches several read-only commands into one exec, framed by
 * section markers. This lets a fake host answer each statement on its own (rules, prefix
 * fixtures, a tiny virtual filesystem) and reassemble the output the way bash would, so tests do
 * not depend on the adapter's exact batching.
 *
 * Executed: statements separated by newline, `;`, `&&`, `||`; comments; single/double quotes;
 * `$VAR`, `${VAR}`, `$1..$9`, `$?`; `VAR=value` assignments and env prefixes; fd redirections to
 * /dev/null and between 1/2 (`2>&1`, `>/dev/null`, `&>/dev/null`, `>&2`); one-line function
 * definitions `name(){ ...; }` and calls; `exit [n]`; builtins echo, printf, true, false, `:`,
 * export, set, unset, cd, test / `[`, and (with a virtual filesystem) cat and ls.
 *
 * Opaque (NOT executed): compound statements (if / for / while / until / case, `{ }` groups,
 * subshells) and anything containing command substitution `$(...)` / backticks or `${x##...}`
 * operators. Such a statement is answered as a whole by a rule or fixture matching its text,
 * otherwise by the host's unmatched policy. Pipelines are likewise answered as a whole.
 *
 * Throws UnsupportedShellError (the host then falls back to whole-exec rules) only for
 * here-documents, background jobs and unbalanced quotes/blocks.
 *
 * The read-only guard runs on the whole exec BEFORE interpretation; this module never decides
 * whether a command is safe.
 */

export class UnsupportedShellError extends Error {
  constructor(message: string) {
    super(`[fake-shell] ${message}`);
    this.name = 'UnsupportedShellError';
  }
}

export type ShellConnector = 'start' | ';' | '&&' | '||';

export interface ShellStatement {
  /** Raw statement text (quotes preserved). */
  text: string;
  /** How it is joined to the previous statement. */
  op: ShellConnector;
  /** Compound / substitution: answered as a whole, never executed. */
  opaque?: boolean;
  /** Set for `name(){ body; }`: the function name and its parsed body. */
  fn?: { name: string; body: ShellStatement[] };
}

const OPEN_KW = new Set(['if', 'for', 'while', 'until', 'case', 'select']);
const CLOSE_KW: Record<string, string> = { fi: 'if', done: 'loop', esac: 'case' };
const STRAY_KW = new Set(['then', 'else', 'elif', 'do', 'fi', 'done', 'esac', 'in']);

/** Splits a script into top-level statements. Compound constructs stay one (opaque) statement. */
export function parseShellScript(script: string): ShellStatement[] {
  const out: ShellStatement[] = [];
  let buf = '';
  let opaque = false;
  let pending: ShellConnector = 'start';
  const stack: string[] = []; // 'if' | 'loop' | 'case' | '{' | '('
  const s = script.replace(/\\\r?\n/g, ''); // line continuations
  let i = 0;

  const flush = (next: ShellConnector, fromNewline: boolean) => {
    const text = buf.trim();
    const wasOpaque = opaque;
    buf = '';
    opaque = false;
    if (!text) {
      // `a &&\n b` keeps the && ; a bare `;` after nothing is ignored.
      if (fromNewline && (pending === '&&' || pending === '||')) return;
      if (next === '&&' || next === '||') throw new UnsupportedShellError(`'${next}' without a left-hand command`);
      return;
    }
    const first = text.split(/\s+/)[0];
    if (STRAY_KW.has(first)) throw new UnsupportedShellError(`unexpected '${first}'`);
    const st: ShellStatement = { text, op: out.length === 0 ? 'start' : pending };
    const fn = /^([A-Za-z_]\w*)\s*\(\s*\)\s*\{([\s\S]*)\}$/.exec(text);
    if (fn) st.fn = { name: fn[1], body: parseShellScript(fn[2]) };
    else if (wasOpaque) st.opaque = true;
    out.push(st);
    pending = next;
  };

  const wordStart = () => buf.length === 0 || /[\s;&|(){}]/.test(buf[buf.length - 1]);

  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) throw new UnsupportedShellError('unterminated single quote');
      buf += s.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === '"') {
      // Double quotes may contain $( ... ) with its own quotes.
      let j = i + 1;
      let sub = 0;
      for (; j < s.length; j++) {
        const d = s[j];
        if (d === '\\') {
          j++;
        } else if (d === '$' && s[j + 1] === '(') {
          sub++;
          opaque = true;
          j++;
        } else if (d === '`') {
          opaque = true;
        } else if (d === '$' && s[j + 1] === '{' && /^\$\{\w+[^\w}]/.test(s.slice(j, j + 40))) {
          opaque = true; // ${x##*/}, ${x:-y}: operators are not modelled
        } else if (d === ')' && sub > 0) {
          sub--;
        } else if (d === '"') {
          if (sub === 0) break;
          const close = s.indexOf('"', j + 1); // nested quote inside $( )
          if (close < 0) break;
          j = close;
        }
      }
      if (j >= s.length) throw new UnsupportedShellError('unterminated double quote');
      buf += s.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '\\') {
      buf += s.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '#' && wordStart()) {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl;
      continue;
    }
    if (c === '<' && s[i + 1] === '<') throw new UnsupportedShellError('here-documents are not supported');
    if (c === '`') {
      const end = s.indexOf('`', i + 1);
      if (end < 0) throw new UnsupportedShellError('unterminated backtick');
      opaque = true;
      buf += s.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === '$' && s[i + 1] === '{' && /^\$\{\w+[^\w}]/.test(s.slice(i, i + 40))) opaque = true;
    if (c === '$' && s[i + 1] === '(') {
      opaque = true;
      stack.push('(');
      buf += '$(';
      i += 2;
      continue;
    }
    if (c === '(') {
      // `name()` of a function definition is not a subshell.
      if (s[i + 1] === ')' && /\w\s*$/.test(buf)) {
        buf += '()';
        i += 2;
        continue;
      }
      opaque = true;
      stack.push('(');
      buf += c;
      i++;
      continue;
    }
    if (c === ')') {
      if (stack[stack.length - 1] === '(') stack.pop();
      else if (stack[stack.length - 1] !== 'case') throw new UnsupportedShellError("unbalanced ')'");
      buf += c;
      i++;
      continue;
    }
    if ((c === '{' || c === '}') && wordStart() && /^([\s;]|$)/.test(s[i + 1] ?? '')) {
      if (c === '{') {
        stack.push('{');
        if (!/\(\)\s*$/.test(buf)) opaque = true;
      } else if (stack[stack.length - 1] === '{') stack.pop();
      else throw new UnsupportedShellError("unbalanced '}'");
      buf += c;
      i++;
      continue;
    }
    if (/[A-Za-z]/.test(c) && wordStart()) {
      const word = /^[A-Za-z_]\w*/.exec(s.slice(i))![0];
      const after = s[i + word.length] ?? '';
      if (/[\s;)&|]|^$/.test(after)) {
        const top = stack[stack.length - 1];
        const isCmdPos = /(^|[;&|({]|\b(then|do|else|elif)\s)\s*$/.test(buf) || buf.trim() === '';
        if (isCmdPos && OPEN_KW.has(word)) {
          stack.push(word === 'if' ? 'if' : word === 'case' ? 'case' : 'loop');
          opaque = true;
        } else if (isCmdPos && CLOSE_KW[word] && top === CLOSE_KW[word]) {
          stack.pop();
        }
      }
      buf += word;
      i += word.length;
      continue;
    }
    if (stack.length > 0) {
      buf += c;
      i++;
      continue;
    }
    if (c === '\n') {
      flush(';', true);
      i++;
      continue;
    }
    if (c === ';') {
      flush(';', false);
      i++;
      continue;
    }
    if (c === '&' && s[i + 1] === '&') {
      flush('&&', false);
      i += 2;
      continue;
    }
    if (c === '|' && s[i + 1] === '|') {
      flush('||', false);
      i += 2;
      continue;
    }
    if (c === '&') {
      const prev = buf[buf.length - 1];
      if (prev === '>' || prev === '<' || s[i + 1] === '>') {
        buf += c;
        i++;
        continue;
      }
      throw new UnsupportedShellError('background jobs are not supported');
    }
    buf += c;
    i++;
  }
  if (stack.length > 0) throw new UnsupportedShellError(`unterminated '${stack[stack.length - 1]}' block`);
  flush(';', true);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Words, expansion, redirections
// ---------------------------------------------------------------------------------------------

/** A raw token as written (quotes kept), split on unquoted whitespace and `|`. */
export function rawTokens(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let i = 0;
  const push = () => {
    if (cur) out.push(cur);
    cur = '';
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      cur += text.slice(i, end + 1);
      i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) if (text[j] === '\\') j++;
      cur += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '\\') {
      cur += text.slice(i, i + 2);
      i += 2;
    } else if (/\s/.test(c)) {
      push();
      i++;
    } else if (c === '|') {
      push();
      out.push('|');
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  push();
  return out;
}

export interface ExpandedWord {
  value: string;
  /** Unquoted `*`/`?` present: eligible for glob expansion. */
  glob: boolean;
}

/** Expands one raw token (quote removal, `$VAR`, `${VAR}`, `$?`). */
export function expandWord(raw: string, vars: Record<string, string>, lastExit: number): ExpandedWord {
  let value = '';
  let glob = false;
  let i = 0;
  const expandVar = (from: number): [string, number] => {
    if (raw[from] === '?') return [String(lastExit), from + 1];
    if (raw[from] === '{') {
      const end = raw.indexOf('}', from);
      const name = raw.slice(from + 1, end);
      if (!/^\w+$/.test(name)) throw new UnsupportedShellError(`parameter expansion '\${${name}}' is not supported`);
      return [vars[name] ?? '', end + 1];
    }
    const m = /^\w+/.exec(raw.slice(from));
    if (!m) return ['$', from];
    return [vars[m[0]] ?? '', from + m[0].length];
  };
  while (i < raw.length) {
    const c = raw[i];
    if (c === "'") {
      const end = raw.indexOf("'", i + 1);
      value += raw.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      i++;
      while (i < raw.length && raw[i] !== '"') {
        if (raw[i] === '\\' && /["\\$`\n]/.test(raw[i + 1] ?? '')) {
          value += raw[i + 1];
          i += 2;
        } else if (raw[i] === '$') {
          const [v, next] = expandVar(i + 1);
          value += v;
          i = next;
        } else {
          value += raw[i++];
        }
      }
      i++;
    } else if (c === '\\') {
      value += raw[i + 1] ?? '';
      i += 2;
    } else if (c === '$') {
      const [v, next] = expandVar(i + 1);
      value += v;
      i = next;
    } else {
      if (c === '*' || c === '?') glob = true;
      value += c;
      i++;
    }
  }
  return { value, glob };
}

type FdTarget = 'out' | 'err' | 'null';

const REDIRECT_RE = /^(\d|&)?(>>?|<)(&\d|.*)$/;

/** Separates redirection tokens from command tokens and resolves where fd 1 and 2 end up. */
export function extractRedirections(tokens: string[]): { words: string[]; fd: { 1: FdTarget; 2: FdTarget } } {
  const fd: { 1: FdTarget; 2: FdTarget } = { 1: 'out', 2: 'err' };
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const m = REDIRECT_RE.exec(t);
    if (!m || t.startsWith("'") || t.startsWith('"')) {
      words.push(t);
      continue;
    }
    let target = m[3];
    if (!target) target = tokens[++i] ?? '';
    const op = m[2];
    if (op === '<') continue; // input redirection: nothing to model
    const dest: FdTarget =
      target === '/dev/null' ? 'null' : target === '&1' ? fd[1] : target === '&2' ? fd[2] : 'null'; // file targets: guard already judged them
    if (m[1] === '&') {
      fd[1] = dest;
      fd[2] = dest;
    } else if (m[1] === '2') {
      fd[2] = dest;
    } else {
      fd[1] = dest;
    }
  }
  return { words, fd };
}

// ---------------------------------------------------------------------------------------------
// Virtual filesystem
// ---------------------------------------------------------------------------------------------

export class VirtualFs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>(['/']);

  constructor(files: Record<string, string> = {}, dirs: string[] = []) {
    for (const [p, content] of Object.entries(files)) this.addFile(p, content);
    for (const d of dirs) this.addDir(d);
  }

  get configured(): boolean {
    return this.files.size > 0 || this.dirs.size > 1;
  }

  addFile(path: string, content: string): void {
    const p = norm(path);
    this.files.set(p, content);
    this.addDir(parent(p));
  }

  addDir(path: string): void {
    for (let p = norm(path); p !== '/'; p = parent(p)) this.dirs.add(p);
  }

  isFile(p: string): boolean {
    return this.files.has(norm(p));
  }

  isDir(p: string): boolean {
    return this.dirs.has(norm(p));
  }

  children(dir: string): string[] {
    const d = norm(dir);
    const prefix = d === '/' ? '/' : d + '/';
    const names = new Set<string>();
    for (const p of [...this.files.keys(), ...this.dirs]) {
      if (p !== d && p.startsWith(prefix)) names.add(p.slice(prefix.length).split('/')[0]);
    }
    return [...names].sort();
  }

  glob(pattern: string): string[] {
    const re = new RegExp(
      '^' + norm(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$',
    );
    return [...new Set([...this.files.keys(), ...this.dirs])].filter((p) => re.test(p)).sort();
  }
}

function norm(p: string): string {
  const n = ('/' + p).replace(/\/+/g, '/').replace(/\/$/, '');
  return n === '' ? '/' : n;
}

function parent(p: string): string {
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

// ---------------------------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------------------------

export interface SimpleResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Answers one external (non-builtin) command. `text` is the command with env prefixes and
 * redirections removed; `words` are its expanded words. Returns undefined when nothing answers
 * (the caller applies its unmatched policy), or `{ fail }` to fail the whole exec at transport level.
 */
export type ExternalResolver = (text: string, words: string[]) => SimpleResult | { fail: string } | undefined;

export interface InterpretResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  /** Set when a statement asked for a transport failure. */
  fail?: string;
}

function printfFormat(format: string, args: string[]): string {
  const unescape = (s: string) =>
    s.replace(/\\(n|t|r|\\|"|'|0|a|b|f|v)/g, (_m, ch: string) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'", 0: '\0', a: '\x07', b: '\b', f: '\f', v: '\v' })[ch] ?? ch);
  let out = '';
  let rest = [...args];
  do {
    let used = 0;
    out += unescape(format).replace(/%([-0-9.]*)([sdbc%])/g, (_m, _w, conv: string) => {
      if (conv === '%') return '%';
      const a = rest[used++] ?? '';
      if (conv === 'd') return String(parseInt(a, 10) || 0);
      if (conv === 'b') return unescape(a);
      if (conv === 'c') return a.slice(0, 1);
      return a;
    });
    rest = rest.slice(used);
    if (used === 0) break;
  } while (rest.length > 0);
  return out;
}

function evalTest(args: string[], fs: VirtualFs): boolean {
  if (args[0] === '!') return !evalTest(args.slice(1), fs);
  if (args.length === 0) return false;
  if (args.length === 1) return args[0] !== '';
  if (args.length === 2) {
    const [op, v] = args;
    switch (op) {
      case '-d':
        return fs.isDir(v);
      case '-e':
      case '-r':
      case '-s':
        return fs.isDir(v) || fs.isFile(v);
      case '-f':
        return fs.isFile(v);
      case '-n':
        return v !== '';
      case '-z':
        return v === '';
      default:
        throw new UnsupportedShellError(`test operator '${op}' is not supported`);
    }
  }
  if (args.length === 3) {
    const [a, op, b] = args;
    if (op === '=' || op === '==') return a === b;
    if (op === '!=') return a !== b;
    const x = Number(a);
    const y = Number(b);
    if (op === '-eq') return x === y;
    if (op === '-ne') return x !== y;
    if (op === '-gt') return x > y;
    if (op === '-lt') return x < y;
    if (op === '-ge') return x >= y;
    if (op === '-le') return x <= y;
  }
  throw new UnsupportedShellError(`test expression '${args.join(' ')}' is not supported`);
}

export interface InterpretOptions {
  fs: VirtualFs;
  /** Answers external commands (rules, fixtures, sudo). */
  resolveExternal: ExternalResolver;
  /** Answers a command nothing else answered (the host's unmatched policy). */
  unmatched: (text: string, words: string[]) => SimpleResult;
  /** Initial variables. */
  vars?: Record<string, string>;
}

/** Runs a parsed script. */
export function interpretShell(statements: ShellStatement[], opts: InterpretOptions): InterpretResult {
  const ctx: ExecCtx = { vars: { ...(opts.vars ?? {}) }, fns: new Map(), last: 0, opts, depth: 0 };
  const r = runStatements(statements, ctx);
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, fail: r.fail };
}

interface ExecCtx {
  vars: Record<string, string>;
  fns: Map<string, ShellStatement[]>;
  last: number;
  opts: InterpretOptions;
  depth: number;
}

interface RunResult extends InterpretResult {
  /** `exit` was executed: stop everything. */
  exited?: boolean;
}

function runStatements(statements: ShellStatement[], ctx: ExecCtx): RunResult {
  let stdout = '';
  let stderr = '';
  const route = (data: string, to: FdTarget) => {
    if (!data || to === 'null') return;
    if (to === 'out') stdout += data;
    else stderr += data;
  };

  for (const st of statements) {
    if (st.op === '&&' && ctx.last !== 0) continue;
    if (st.op === '||' && ctx.last === 0) continue;

    if (st.fn) {
      ctx.fns.set(st.fn.name, st.fn.body);
      ctx.last = 0;
      continue;
    }

    if (st.opaque) {
      // Compound / substitution: never executed, answered as a whole.
      const assign = /^([A-Za-z_]\w*)=\S*$/.exec(st.text);
      let r: SimpleResult;
      if (assign) {
        ctx.vars[assign[1]] = '';
        r = { stdout: '', stderr: '', exitCode: 0 };
      } else {
        const first = st.text.split(/\s+/)[0];
        const ext = ctx.opts.resolveExternal(st.text, [first]);
        if (ext && 'fail' in ext) return { stdout, stderr, exitCode: 255, fail: ext.fail };
        r = ext ?? ctx.opts.unmatched(st.text, [first]);
      }
      route(r.stdout, 'out');
      route(r.stderr, 'err');
      ctx.last = r.exitCode;
      continue;
    }

    const { words: rawWords, fd } = extractRedirections(rawTokens(st.text));
    // Leading VAR=value words.
    let k = 0;
    const assigns: Array<[string, string]> = [];
    while (k < rawWords.length && /^[A-Za-z_]\w*=/.test(rawWords[k])) {
      const eq = rawWords[k].indexOf('=');
      assigns.push([rawWords[k].slice(0, eq), expandWord(rawWords[k].slice(eq + 1), ctx.vars, ctx.last).value]);
      k++;
    }
    const cmdRaw = rawWords.slice(k);
    let r: SimpleResult;
    if (cmdRaw.length === 0) {
      for (const [n, v] of assigns) ctx.vars[n] = v;
      r = { stdout: '', stderr: '', exitCode: 0 };
    } else {
      const expanded = cmdRaw.filter((w) => w !== '|').map((w) => expandWord(w, ctx.vars, ctx.last));
      const words = expanded.map((w) => w.value);
      const name = cmdRaw.includes('|') ? '|' : words[0];
      const text = cmdRaw.join(' ');
      const fnBody = ctx.fns.get(name);
      if (fnBody) {
        if (ctx.depth > 20) throw new UnsupportedShellError('function recursion is too deep');
        // Positional parameters for the call; restored afterwards.
        const saved: Record<string, string | undefined> = {};
        for (let p = 1; p <= 9; p++) {
          saved[p] = ctx.vars[String(p)];
          ctx.vars[String(p)] = words[p] ?? '';
        }
        ctx.depth++;
        const inner = runStatements(fnBody, ctx);
        ctx.depth--;
        for (let p = 1; p <= 9; p++) {
          if (saved[p] === undefined) delete ctx.vars[String(p)];
          else ctx.vars[String(p)] = saved[p] as string;
        }
        route(inner.stdout, fd[1]);
        route(inner.stderr, fd[2]);
        if (inner.fail || inner.exited) return { stdout, stderr, exitCode: inner.exitCode, fail: inner.fail, exited: inner.exited };
        ctx.last = inner.exitCode;
        continue;
      }
      const builtin = runBuiltin(name, words, ctx.vars, ctx.opts.fs);
      if (builtin === 'exit') {
        const code = words[1] !== undefined ? Number(words[1]) & 255 : ctx.last;
        return { stdout, stderr, exitCode: code, exited: true };
      }
      if (builtin) {
        r = builtin;
      } else {
        const ext = ctx.opts.resolveExternal(text, words);
        if (ext && 'fail' in ext) return { stdout, stderr, exitCode: 255, fail: ext.fail };
        r = ext ?? runFsBuiltin(name, expanded, ctx.opts.fs) ?? ctx.opts.unmatched(text, words);
      }
    }
    route(r.stdout, fd[1]);
    route(r.stderr, fd[2]);
    ctx.last = r.exitCode;
  }
  return { stdout, stderr, exitCode: ctx.last };
}

function runBuiltin(name: string, words: string[], vars: Record<string, string>, fs: VirtualFs): SimpleResult | 'exit' | undefined {
  const ok = (stdout = ''): SimpleResult => ({ stdout, stderr: '', exitCode: 0 });
  switch (name) {
    case 'echo': {
      let i = 1;
      let newline = true;
      let escapes = false;
      for (; i < words.length && /^-[neE]+$/.test(words[i]); i++) {
        if (words[i].includes('n')) newline = false;
        if (words[i].includes('e')) escapes = true;
        if (words[i].includes('E')) escapes = false;
      }
      let text = words.slice(i).join(' ');
      if (escapes) text = printfFormat(text.replace(/%/g, '%%'), []);
      return ok(text + (newline ? '\n' : ''));
    }
    case 'printf':
      return ok(words.length > 1 ? printfFormat(words[1], words.slice(2)) : '');
    case 'true':
    case ':':
      return ok();
    case 'false':
      return { stdout: '', stderr: '', exitCode: 1 };
    case 'export':
    case 'readonly':
    case 'local':
      for (const w of words.slice(1)) {
        const eq = w.indexOf('=');
        if (eq > 0) vars[w.slice(0, eq)] = w.slice(eq + 1);
      }
      return ok();
    case 'unset':
      for (const w of words.slice(1)) delete vars[w];
      return ok();
    case 'set':
    case 'cd':
    case 'umask':
    case 'shopt':
      return ok();
    case 'exit':
      return 'exit';
    case 'test':
    case '[': {
      let args = words.slice(1);
      if (name === '[') {
        if (args[args.length - 1] !== ']') return { stdout: '', stderr: "bash: [: missing `]'\n", exitCode: 2 };
        args = args.slice(0, -1);
      }
      return { stdout: '', stderr: '', exitCode: evalTest(args, fs) ? 0 : 1 };
    }
    default:
      return undefined;
  }
}

/** cat / ls against the virtual filesystem (only when it is configured). */
function runFsBuiltin(name: string, expanded: ExpandedWord[], fs: VirtualFs): SimpleResult | undefined {
  if (!fs.configured) return undefined;
  const paths = expanded.slice(1).flatMap((w) => (w.glob ? (fs.glob(w.value).length ? fs.glob(w.value) : [w.value]) : [w.value]));
  if (name === 'cat') {
    const files = paths.filter((p) => !p.startsWith('-'));
    let stdout = '';
    let stderr = '';
    let exitCode = 0;
    for (const p of files) {
      if (fs.isFile(p)) stdout += fs.files.get(norm(p));
      else {
        stderr += fs.isDir(p) ? `cat: ${p}: Is a directory\n` : `cat: ${p}: No such file or directory\n`;
        exitCode = 1;
      }
    }
    return { stdout, stderr, exitCode };
  }
  if (name === 'ls') {
    const targets = paths.filter((p) => !p.startsWith('-'));
    let stdout = '';
    let stderr = '';
    let exitCode = 0;
    for (const p of targets.length ? targets : ['.']) {
      if (fs.isDir(p)) stdout += fs.children(p).map((c) => c + '\n').join('');
      else if (fs.isFile(p)) stdout += p + '\n';
      else {
        stderr += `ls: cannot access '${p}': No such file or directory\n`;
        exitCode = 2;
      }
    }
    return { stdout, stderr, exitCode };
  }
  return undefined;
}
