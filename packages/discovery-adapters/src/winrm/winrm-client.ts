/**
 * Minimal WS-Management (WinRM) client: remote shell Create / Command / Receive / Delete.
 *
 * Behaviour (ADR-006, backlog M1-01):
 * - Default transport is HTTPS on 5986 with certificate verification ON. Plain HTTP (5985) is
 *   used only when `scheme: 'http'` is requested explicitly.
 * - Exactly one authentication attempt: HTTP 401/403 is never retried and becomes
 *   `DiscoveryAuthError` (errorType 'auth'), so a bad password cannot lock out the account.
 * - Only transient connection errors (ECONNRESET, ECONNREFUSED, ...) are retried, at most
 *   `retries` times (default 2, capped at 2). A Command request is retried only when the
 *   connection was never established, so a script is never started twice.
 * - All failures are typed: auth / timeout / connection / parse (see ../errors). Messages never
 *   contain credentials or the script text.
 * - Scripts are sent as `powershell.exe -EncodedCommand <base64 UTF-16LE>`, which survives
 *   newlines, quotes and `%` (the cmd.exe shell would otherwise mangle them). The command line
 *   is limited to 8191 characters by cmd.exe; longer scripts are rejected before sending.
 * - The shell is created with WINRS_CODEPAGE=65001 so non-ASCII output (VM names) is UTF-8.
 */
import { request as httpRequest, Agent as HttpAgent, RequestOptions } from 'http';
import { request as httpsRequest, Agent as HttpsAgent, RequestOptions as HttpsRequestOptions } from 'https';
import { randomUUID } from 'crypto';
import { buildType1Message, parseType2Message, buildType3Message, splitNtlmUser } from './ntlm';

/**
 * Windows WinRM (default config: Negotiate=true) offers only the SPNEGO scheme `Negotiate`. It
 * accepts raw NTLMSSP tokens inside it, but answers an `Authorization: NTLM ...` request with a
 * bare `WWW-Authenticate: Negotiate` and no challenge. So NTLM tokens are sent as `Negotiate`.
 * Found in the first local lab run (2026-12-14); the fake WinRM transport had accepted `NTLM`.
 */
function asNegotiate(ntlmHeader: string): string {
  return 'Negotiate ' + ntlmHeader.replace(/^NTLM\s+/i, '');
}
import { DiscoveryAuthError, DiscoveryConnectionError, DiscoveryParseError, DiscoveryTimeoutError } from '../errors';

export interface WinRmOptions {
  host: string;
  /** Default: 5986 for https, 5985 for http. */
  port?: number;
  /** Default: 'https'. */
  scheme?: 'http' | 'https';
  username: string;
  password: string;
  domain?: string;
  /** Default: 'ntlm'. Basic is only acceptable over HTTPS. */
  auth?: 'ntlm' | 'basic';
  /** Per HTTP request (socket idle) timeout. Default 30 s. */
  timeoutMs?: number;
  /** Overall limit for one command (all Receive polls). Default 5 min. */
  commandTimeoutMs?: number;
  maxOutputSizeKb?: number;
  /** Verify the host's TLS certificate (https only). Default true. */
  verifyCert?: boolean;
  /** Extra CA certificate(s) (PEM) for hosts with an internal CA. */
  ca?: string | Buffer | Array<string | Buffer>;
  /** Retries for transient connection errors only. Default 2, max 2. Never applied to auth errors. */
  retries?: number;
  retryDelayMs?: number;
}

/** The part of the client that adapters use; the injectable factory returns this. */
export interface WinRmExecutor {
  executePowerShell(script: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  /** Optional: releases keep-alive sockets. */
  close?(): void;
}

/** Options accepted by `WinRmClient.fromCredentials` (and by an injected client factory). */
export interface WinRmConnectOptions {
  hostAddress: string;
  username: string;
  password: string;
  domain?: string;
  port?: number;
  /** Preferred over `useHttps`. Default 'https'. */
  scheme?: 'http' | 'https';
  /** Legacy flag: true → https, false → http. Ignored when `scheme` is set. */
  useHttps?: boolean;
  timeoutSeconds?: number;
  commandTimeoutSeconds?: number;
  verifyCert?: boolean;
  retries?: number;
  retryDelayMs?: number;
}

/** cmd.exe command-line limit (the WinRM cmd shell runs commands through cmd.exe). */
export const WINRM_MAX_COMMAND_LINE = 8191;
const PS_EXE = 'powershell.exe';
const PS_ARGS_PREFIX = '-NoProfile -NonInteractive -EncodedCommand ';

/** Builds the powershell.exe arguments for a script; exported for length checks in tests. */
export function encodePowerShellArguments(script: string): string {
  return PS_ARGS_PREFIX + Buffer.from(script, 'utf16le').toString('base64');
}

/** Length of the full command line cmd.exe will see for this script. */
export function powerShellCommandLineLength(script: string): number {
  return PS_EXE.length + 1 + encodePowerShellArguments(script).length;
}

const ACTION_CREATE = 'http://schemas.xmlsoap.org/ws/2004/09/transfer/Create';
const ACTION_DELETE = 'http://schemas.xmlsoap.org/ws/2004/09/transfer/Delete';
const ACTION_COMMAND = 'http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Command';
const ACTION_RECEIVE = 'http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Receive';

/** Connection errors worth retrying. Only the first group is safe for a Command request. */
const NOT_CONNECTED_CODES = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);
const MID_REQUEST_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED']);
const TLS_CODES = /^(CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|ERR_TLS_CERT_ALTNAME_INVALID|ERR_SSL_)/;

interface HttpResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

class TransportError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'connection',
    readonly code: string | undefined,
    /** True when the request may have reached the server. */
    readonly mayHaveReachedServer: boolean,
  ) {
    super(message);
  }
}

function extractFaultReason(body: string): string | undefined {
  const m = /<s:Text[^>]*>([^<]*)<\/s:Text>/.exec(body) ?? /<f:Message>([^<]*)<\/f:Message>/.exec(body);
  if (!m) return undefined;
  const text = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
  return text.length > 300 ? text.slice(0, 297) + '...' : text;
}

function headerString(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v.join(', ') : v;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export class WinRmClient implements WinRmExecutor {
  private readonly opts: Required<Omit<WinRmOptions, 'ca'>> & Pick<WinRmOptions, 'ca'>;
  private readonly agent: HttpAgent | HttpsAgent;

  constructor(opts: WinRmOptions) {
    const scheme = opts.scheme ?? 'https';
    this.opts = {
      domain: '',
      auth: 'ntlm',
      timeoutMs: 30000,
      commandTimeoutMs: 300000,
      maxOutputSizeKb: 150,
      verifyCert: true,
      retries: 2,
      retryDelayMs: 1000,
      ...opts,
      scheme,
      port: opts.port ?? (scheme === 'https' ? 5986 : 5985),
    };
    this.opts.retries = Math.max(0, Math.min(2, this.opts.retries));
    // NTLM authenticates a connection: keep Type 1 / Type 3 on the same socket.
    this.agent =
      scheme === 'https'
        ? new HttpsAgent({ keepAlive: true, maxSockets: 1, rejectUnauthorized: this.opts.verifyCert, ca: this.opts.ca })
        : new HttpAgent({ keepAlive: true, maxSockets: 1 });
  }

  /** Effective connection settings (no secrets), for logging and tests. */
  get connection(): { host: string; scheme: 'http' | 'https'; port: number; verifyCert: boolean; auth: 'ntlm' | 'basic' } {
    return {
      host: this.opts.host,
      scheme: this.opts.scheme,
      port: this.opts.port,
      verifyCert: this.opts.scheme === 'https' ? this.opts.verifyCert : false,
      auth: this.opts.auth,
    };
  }

  close(): void {
    this.agent.destroy();
  }

  private get baseUrl(): string {
    return `${this.opts.scheme}://${this.opts.host}:${this.opts.port}/wsman`;
  }

  /** Removes anything secret-looking from a message before it leaves the client. */
  private sanitize(message: string): string {
    let m = message;
    if (this.opts.password) m = m.split(this.opts.password).join('***');
    m = m.replace(/(Authorization:\s*)(Basic|NTLM|Negotiate)\s+\S+/gi, '$1$2 ***');
    return m.length > 500 ? m.slice(0, 497) + '...' : m;
  }

  private doRequest(headers: Record<string, string>, body: string, timeoutMs: number): Promise<HttpResponse> {
    const reqOpts: RequestOptions & HttpsRequestOptions = {
      hostname: this.opts.host,
      port: this.opts.port,
      path: '/wsman',
      method: 'POST',
      headers,
      agent: this.agent,
      ...(this.opts.scheme === 'https' ? { rejectUnauthorized: this.opts.verifyCert, ca: this.opts.ca } : {}),
    };
    return new Promise<HttpResponse>((resolve, reject) => {
      let connected = false;
      let timedOut = false;
      const reqFn = this.opts.scheme === 'https' ? httpsRequest : httpRequest;
      const req = reqFn(reqOpts, (res) => {
        connected = true;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            body: Buffer.concat(chunks).toString('utf-8'),
          }),
        );
        res.on('error', (e: Error) => reject(new TransportError(this.sanitize(e.message), 'connection', undefined, true)));
      });
      // Keep-alive sockets are reused across requests: a reused socket is already connected, and a
      // per-request 'on' listener would pile up (MaxListenersExceededWarning seen in the lab run).
      req.on('socket', (s: { connecting?: boolean; once?: (ev: string, cb: () => void) => void } | undefined) => {
        if (s && s.connecting === false) connected = true;
        else s?.once?.('connect', () => (connected = true));
      });
      req.setTimeout(timeoutMs, () => {
        timedOut = true;
        req.destroy(new Error(`WinRM request timed out after ${timeoutMs}ms`));
      });
      req.on('error', (err: NodeJS.ErrnoException) => {
        const code = err.code;
        if (timedOut || code === 'ETIMEDOUT' || /timed out/i.test(err.message)) {
          reject(new TransportError(`WinRM request timed out after ${timeoutMs}ms`, 'timeout', code ?? 'ETIMEDOUT', true));
          return;
        }
        if (code && TLS_CODES.test(code)) {
          reject(
            new TransportError(
              `TLS certificate verification failed for ${this.opts.host}:${this.opts.port} (${code}). ` +
                'Install a trusted certificate on the host or supply its CA; verification stays on by default.',
              'connection',
              code,
              false,
            ),
          );
          return;
        }
        const reached = !(code && NOT_CONNECTED_CODES.has(code)) && connected;
        reject(new TransportError(this.sanitize(err.message), 'connection', code, reached || (!!code && MID_REQUEST_CODES.has(code))));
      });
      req.write(body);
      req.end();
    });
  }

  private authFailed(scheme: 'NTLM' | 'Basic', status: number): DiscoveryAuthError {
    return new DiscoveryAuthError(
      status === 403
        ? `WinRM access denied (HTTP 403, ${scheme}): the account is not allowed to use remote management on this host`
        : `WinRM authentication failed (${scheme})`,
      this.opts.host,
    );
  }

  private httpFailure(res: HttpResponse): DiscoveryConnectionError | DiscoveryAuthError {
    const reason = extractFaultReason(res.body);
    // WSManFault Code 5 (ERROR_ACCESS_DENIED): the logon worked, but the account may not open a
    // remote shell. Windows only grants the shell (WinRM RootSDDL) to Administrators by default;
    // "Remote Management Users" covers PowerShell endpoints only. This is a permission problem,
    // not a network one (lab finding 2026-12-14), so it is typed 'auth' and never retried.
    if (/<(?:\w+:)?WSManFault\b[^>]*\bCode="5"/.test(res.body)) {
      return new DiscoveryAuthError(
        this.sanitize(
          `WinRM access denied (HTTP ${res.statusCode}${reason ? `: ${reason}` : ''}): the account authenticated but may not open a ` +
            'remote shell. Use an account in the local Administrators group, or grant it Read and Execute in the WinRM RootSDDL.',
        ),
        this.opts.host,
      );
    }
    return new DiscoveryConnectionError(
      this.sanitize(`WinRM request failed: HTTP ${res.statusCode}${reason ? `: ${reason}` : ''}`),
      this.opts.host,
    );
  }

  private async requestNtlm(soapBody: string, timeoutMs: number): Promise<HttpResponse> {
    const contentType = 'application/soap+xml;charset=UTF-8';
    const contentLen = String(Buffer.byteLength(soapBody, 'utf-8'));
    const { user, domain } = splitNtlmUser(this.opts.username, this.opts.domain);

    // Type 1 (Negotiate)
    const step1 = await this.doRequest(
      { Authorization: asNegotiate(buildType1Message()), 'Content-Type': contentType, 'Content-Length': contentLen },
      soapBody,
      timeoutMs,
    );
    if (step1.statusCode !== 401) return step1;

    const challenge = (headerString(step1.headers['www-authenticate']) ?? '')
      .split(/,\s*/)
      .find((h) => /^(NTLM|Negotiate) \S+/i.test(h));
    if (!challenge) {
      throw new DiscoveryAuthError(
        'WinRM host did not offer an NTLM challenge (check that Negotiate/NTLM authentication is enabled on the WinRM service)',
        this.opts.host,
      );
    }

    let type3: string;
    try {
      type3 = asNegotiate(buildType3Message(parseType2Message(challenge), user, this.opts.password, domain, ''));
    } catch (e) {
      throw new DiscoveryAuthError(`Invalid NTLM challenge from host: ${(e as Error).message}`, this.opts.host);
    }

    // Type 3 (Authenticate) — exactly one attempt per request.
    return this.doRequest(
      { Authorization: type3, 'Content-Type': contentType, 'Content-Length': contentLen },
      soapBody,
      timeoutMs,
    );
  }

  private requestBasic(soapBody: string, timeoutMs: number): Promise<HttpResponse> {
    const user = this.opts.domain && !this.opts.username.includes('\\') ? `${this.opts.domain}\\${this.opts.username}` : this.opts.username;
    const credentials = Buffer.from(`${user}:${this.opts.password}`).toString('base64');
    return this.doRequest(
      {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/soap+xml;charset=UTF-8',
        'Content-Length': String(Buffer.byteLength(soapBody, 'utf-8')),
      },
      soapBody,
      timeoutMs,
    );
  }

  /** Sends one WS-Man request. Returns the raw HTTP response (status 200 or a SOAP fault). */
  private async send(action: string, soapBody: string, timeoutMs = this.opts.timeoutMs): Promise<HttpResponse> {
    const scheme = this.opts.auth === 'ntlm' ? 'NTLM' : 'Basic';
    for (let attempt = 0; ; attempt++) {
      let res: HttpResponse;
      try {
        res = this.opts.auth === 'ntlm' ? await this.requestNtlm(soapBody, timeoutMs) : await this.requestBasic(soapBody, timeoutMs);
      } catch (err) {
        if (!(err instanceof TransportError)) throw err;
        if (err.kind === 'timeout') throw new DiscoveryTimeoutError(err.message, this.opts.host, timeoutMs);
        const transient = !!err.code && (NOT_CONNECTED_CODES.has(err.code) || MID_REQUEST_CODES.has(err.code));
        const safeToRepeat = action !== ACTION_COMMAND || !err.mayHaveReachedServer;
        if (transient && safeToRepeat && attempt < this.opts.retries) {
          if (this.opts.retryDelayMs > 0) await new Promise((r) => setTimeout(r, this.opts.retryDelayMs));
          continue;
        }
        throw new DiscoveryConnectionError(err.message, this.opts.host, err.code);
      }
      // Authentication failures are final: never retried (account lockout, ADR-006).
      if (res.statusCode === 401 || res.statusCode === 403) throw this.authFailed(scheme, res.statusCode);
      return res;
    }
  }

  private async request(action: string, soapBody: string): Promise<string> {
    const res = await this.send(action, soapBody);
    if (res.statusCode !== 200) throw this.httpFailure(res);
    return res.body;
  }

  private header(action: string, extra = '', operationTimeoutS?: number, maxEnvelope = 153600): string {
    const opTimeout = operationTimeoutS ?? Math.max(1, Math.floor(this.opts.timeoutMs / 1000));
    return `
  <s:Header>
    <a:To>${xmlEscape(this.baseUrl)}</a:To>
    <w:ResourceURI s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/cmd</w:ResourceURI>
    <a:ReplyTo><a:Address s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:Address></a:ReplyTo>
    <w:MaxEnvelopeSize s:mustUnderstand="true">${maxEnvelope}</w:MaxEnvelopeSize>
    <a:MessageID>uuid:${randomUUID()}</a:MessageID>
    <w:Locale xml:lang="en-US" s:mustUnderstand="false"/>
    <p:DataLocale xml:lang="en-US" s:mustUnderstand="false"/>
    <w:OperationTimeout>PT${opTimeout}.000S</w:OperationTimeout>
    <a:Action s:mustUnderstand="true">${action}</a:Action>${extra}
  </s:Header>`;
  }

  private static readonly NS =
    'xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing" ' +
    'xmlns:w="http://schemas.dmtf.org/wbem/wsman/1/wsman.xsd" xmlns:p="http://schemas.microsoft.com/wbem/wsman/1/wsman.xsd" ' +
    'xmlns:rsp="http://schemas.microsoft.com/wbem/wsman/1/windows/shell"';

  private selector(shellId: string): string {
    return `\n    <w:SelectorSet><w:Selector Name="ShellId">${xmlEscape(shellId)}</w:Selector></w:SelectorSet>`;
  }

  async createShell(): Promise<string> {
    const options =
      '\n    <w:OptionSet><w:Option Name="WINRS_NOPROFILE">TRUE</w:Option><w:Option Name="WINRS_CODEPAGE">65001</w:Option></w:OptionSet>';
    const envelope = `<s:Envelope ${WinRmClient.NS}>${this.header(ACTION_CREATE, options)}
  <s:Body>
    <rsp:Shell>
      <rsp:Environment><rsp:Variable Name="WINRM_CLIENT">pwt-migration</rsp:Variable></rsp:Environment>
      <rsp:InputStreams>stdin</rsp:InputStreams>
      <rsp:OutputStreams>stdout stderr</rsp:OutputStreams>
      <rsp:IdleTimeOut>PT300.000S</rsp:IdleTimeOut>
    </rsp:Shell>
  </s:Body>
</s:Envelope>`;

    const response = await this.request(ACTION_CREATE, envelope);
    const shellIdMatch = /<rsp:ShellId>([^<]+)<\/rsp:ShellId>/.exec(response) ?? /<w:Selector Name="ShellId">([^<]+)<\/w:Selector>/.exec(response);
    if (!shellIdMatch) throw new DiscoveryParseError('WinRM Create response did not contain a ShellId');
    return shellIdMatch[1];
  }

  /** Starts `powershell.exe -EncodedCommand` for the script. Returns the CommandId. */
  async executeCommand(shellId: string, script: string): Promise<string> {
    const args = encodePowerShellArguments(script);
    if (PS_EXE.length + 1 + args.length > WINRM_MAX_COMMAND_LINE) {
      throw new RangeError(
        `PowerShell script too long for the WinRM cmd shell (${PS_EXE.length + 1 + args.length} > ${WINRM_MAX_COMMAND_LINE} characters encoded)`,
      );
    }
    const envelope = `<s:Envelope ${WinRmClient.NS}>${this.header(ACTION_COMMAND, this.selector(shellId))}
  <s:Body>
    <rsp:CommandLine>
      <rsp:Command>${PS_EXE}</rsp:Command>
      <rsp:Arguments>${args}</rsp:Arguments>
    </rsp:CommandLine>
  </s:Body>
</s:Envelope>`;

    const response = await this.request(ACTION_COMMAND, envelope);
    const cmdIdMatch = /<rsp:CommandId>([^<]+)<\/rsp:CommandId>/.exec(response);
    if (!cmdIdMatch) throw new DiscoveryParseError('WinRM Command response did not contain a CommandId');
    return cmdIdMatch[1];
  }

  async receiveOutput(shellId: string, commandId: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let exitCode = 0;
    const deadline = Date.now() + this.opts.commandTimeoutMs;
    // Receive long-polls up to OperationTimeout; keep it below the socket timeout.
    const opTimeoutS = Math.max(1, Math.floor(this.opts.timeoutMs / 1000) - 2);

    for (;;) {
      if (Date.now() > deadline) {
        throw new DiscoveryTimeoutError(
          `WinRM command did not finish within ${this.opts.commandTimeoutMs}ms`,
          this.opts.host,
          this.opts.commandTimeoutMs,
        );
      }
      const envelope = `<s:Envelope ${WinRmClient.NS}>${this.header(
        ACTION_RECEIVE,
        this.selector(shellId),
        opTimeoutS,
        this.opts.maxOutputSizeKb * 1024,
      )}
  <s:Body>
    <rsp:Receive><rsp:DesiredStream CommandId="${xmlEscape(commandId)}">stdout stderr</rsp:DesiredStream></rsp:Receive>
  </s:Body>
</s:Envelope>`;

      const res = await this.send(ACTION_RECEIVE, envelope);
      if (res.statusCode !== 200) {
        // w:TimedOut: the command is still running and produced no output within OperationTimeout.
        if (/w:TimedOut|2150858793/.test(res.body)) continue;
        throw this.httpFailure(res);
      }
      const response = res.body;

      for (const m of response.matchAll(/<rsp:Stream\b([^>]*?)(?:\/>|>([^<]*)<\/rsp:Stream>)/g)) {
        const name = /Name="([^"]+)"/.exec(m[1])?.[1];
        if (!m[2]) continue;
        const bytes = Buffer.from(m[2], 'base64');
        if (name === 'stdout') out.push(bytes);
        else if (name === 'stderr') err.push(bytes);
      }

      const exitCodeMatch = /<rsp:ExitCode>(-?\d+)<\/rsp:ExitCode>/.exec(response);
      const state = /<rsp:CommandState\b[^>]*State="([^"]*)"/.exec(response)?.[1];
      if (exitCodeMatch) exitCode = parseInt(exitCodeMatch[1], 10);
      if (exitCodeMatch || (state && /\/Done$/.test(state))) break;
    }

    return {
      stdout: Buffer.concat(out).toString('utf-8'),
      stderr: Buffer.concat(err).toString('utf-8'),
      exitCode,
    };
  }

  async deleteShell(shellId: string): Promise<void> {
    const envelope = `<s:Envelope ${WinRmClient.NS}>${this.header(ACTION_DELETE, this.selector(shellId))}
  <s:Body/>
</s:Envelope>`;
    try {
      await this.request(ACTION_DELETE, envelope);
    } catch {
      // Best-effort cleanup — the shell times out on the host (IdleTimeOut) anyway.
    }
  }

  async executePowerShell(script: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    let shellId: string | undefined;
    try {
      shellId = await this.createShell();
      const commandId = await this.executeCommand(shellId, script);
      return await this.receiveOutput(shellId, commandId);
    } finally {
      if (shellId) await this.deleteShell(shellId);
    }
  }

  static fromCredentials(opts: WinRmConnectOptions): WinRmClient {
    const scheme = opts.scheme ?? (opts.useHttps === false ? 'http' : 'https');
    return new WinRmClient({
      host: opts.hostAddress,
      scheme,
      port: opts.port ?? (scheme === 'https' ? 5986 : 5985),
      username: opts.username,
      password: opts.password,
      domain: opts.domain ?? '',
      auth: 'ntlm',
      timeoutMs: (opts.timeoutSeconds ?? 30) * 1000,
      commandTimeoutMs: (opts.commandTimeoutSeconds ?? 300) * 1000,
      verifyCert: opts.verifyCert ?? true,
      ...(opts.retries !== undefined ? { retries: opts.retries } : {}),
      ...(opts.retryDelayMs !== undefined ? { retryDelayMs: opts.retryDelayMs } : {}),
    });
  }
}
