import { request as httpRequest, RequestOptions } from 'http';
import { request as httpsRequest, RequestOptions as HttpsRequestOptions } from 'https';
import { buildType1Message, parseType2Message, buildType3Message } from './ntlm';
import { randomUUID } from 'crypto';

export interface WinRmOptions {
  host: string;
  port?: number;
  scheme?: 'http' | 'https';
  username: string;
  password: string;
  domain?: string;
  auth?: 'ntlm' | 'basic';
  timeoutMs?: number;
  maxOutputSizeKb?: number;
  verifyCert?: boolean;
  retries?: number;
  retryDelayMs?: number;
}

interface HttpResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: string;
}

function doRequest(
  opts: RequestOptions & HttpsRequestOptions,
  body: string,
  scheme: 'http' | 'https',
  timeoutMs: number,
): Promise<HttpResponse> {
  return new Promise<HttpResponse>((resolve, reject) => {
    const reqFn = scheme === 'https' ? httpsRequest : httpRequest;
    const req = reqFn(opts, (res) => {
      let data = '';
      res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[]>,
          body: data,
        });
      });
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`WinRM request timed out after ${timeoutMs}ms`));
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

export class WinRmClient {
  private readonly opts: Required<WinRmOptions>;

  constructor(opts: WinRmOptions) {
    this.opts = {
      port: opts.scheme === 'https' ? 5986 : 5985,
      scheme: 'http',
      domain: '',
      auth: 'ntlm',
      timeoutMs: 30000,
      maxOutputSizeKb: 150,
      verifyCert: true,
      retries: 2,
      retryDelayMs: 1000,
      ...opts,
    };
  }

  private get baseUrl(): string {
    return `${this.opts.scheme}://${this.opts.host}:${this.opts.port}/wsman`;
  }

  private buildRequestOpts(headers: Record<string, string>): RequestOptions {
    return {
      hostname: this.opts.host,
      port: this.opts.port,
      path: '/wsman',
      method: 'POST',
      headers,
      ...(this.opts.scheme === 'https' ? { rejectUnauthorized: this.opts.verifyCert } : {}),
    };
  }

  private async requestNtlm(soapBody: string): Promise<string> {
    const contentType = 'application/soap+xml;charset=UTF-8';
    const contentLen = Buffer.byteLength(soapBody, 'utf-8');

    // Step 1: NTLM Type 1 (Negotiate)
    const type1 = buildType1Message(this.opts.domain, this.opts.host);
    const step1Opts = this.buildRequestOpts({
      'Authorization': type1,
      'Content-Type': contentType,
      'Content-Length': String(contentLen),
    });

    const step1Res = await doRequest(step1Opts, soapBody, this.opts.scheme, this.opts.timeoutMs);

    if (step1Res.statusCode !== 401) {
      if (step1Res.statusCode === 200) return step1Res.body;
      throw new Error(`NTLM step 1: unexpected status ${step1Res.statusCode}`);
    }

    const wwwAuth = Array.isArray(step1Res.headers['www-authenticate'])
      ? step1Res.headers['www-authenticate'][0]
      : step1Res.headers['www-authenticate'] as string;

    if (!wwwAuth?.startsWith('NTLM ')) {
      throw new Error('Server did not respond with NTLM Type 2 challenge');
    }

    // Step 2: Parse NTLM Type 2 (Challenge) from server
    const type2 = parseType2Message(wwwAuth);

    // Step 3: NTLM Type 3 (Authenticate)
    const type3 = buildType3Message(
      type2,
      this.opts.username,
      this.opts.password,
      this.opts.domain,
      this.opts.host,
    );

    const step3Opts = this.buildRequestOpts({
      'Authorization': type3,
      'Content-Type': contentType,
      'Content-Length': String(contentLen),
    });

    const step3Res = await doRequest(step3Opts, soapBody, this.opts.scheme, this.opts.timeoutMs);

    if (step3Res.statusCode === 401) throw new Error('WinRM authentication failed (NTLM)');
    if (step3Res.statusCode !== 200) throw new Error(`WinRM request failed: HTTP ${step3Res.statusCode}\n${step3Res.body}`);

    return step3Res.body;
  }

  private async requestBasic(soapBody: string): Promise<string> {
    const credentials = Buffer.from(
      `${this.opts.domain ? this.opts.domain + '\\' : ''}${this.opts.username}:${this.opts.password}`
    ).toString('base64');

    const reqOpts = this.buildRequestOpts({
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/soap+xml;charset=UTF-8',
      'Content-Length': String(Buffer.byteLength(soapBody, 'utf-8')),
    });

    const res = await doRequest(reqOpts, soapBody, this.opts.scheme, this.opts.timeoutMs);
    if (res.statusCode === 401) throw new Error('WinRM authentication failed (Basic)');
    if (res.statusCode !== 200) throw new Error(`WinRM request failed: HTTP ${res.statusCode}`);
    return res.body;
  }

  private async request(soapBody: string): Promise<string> {
    let lastError: Error | undefined;
    for (let attempt = 0; attempt <= this.opts.retries; attempt++) {
      try {
        if (this.opts.auth === 'ntlm') {
          return await this.requestNtlm(soapBody);
        }
        return await this.requestBasic(soapBody);
      } catch (err) {
        lastError = err as Error;
        if (attempt < this.opts.retries) {
          await new Promise((r) => setTimeout(r, this.opts.retryDelayMs));
        }
      }
    }
    throw lastError;
  }

  async createShell(): Promise<string> {
    const envelope = `
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"
            xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
            xmlns:w="http://schemas.dmtf.org/wbem/wsman/1/wsman.xsd"
            xmlns:p="http://schemas.microsoft.com/wbem/wsman/1/wsman.xsd">
  <s:Header>
    <a:To>${this.baseUrl}</a:To>
    <w:ResourceURI s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/cmd</w:ResourceURI>
    <a:ReplyTo><a:Address s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:Address></a:ReplyTo>
    <w:MaxEnvelopeSize s:mustUnderstand="true">153600</w:MaxEnvelopeSize>
    <a:MessageID>uuid:${randomUUID()}</a:MessageID>
    <w:Locale xml:lang="en-US" s:mustUnderstand="false"/>
    <p:DataLocale xml:lang="en-US" s:mustUnderstand="false"/>
    <w:OperationTimeout>PT${Math.floor(this.opts.timeoutMs / 1000)}.000S</w:OperationTimeout>
    <w:Action s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/09/transfer/Create</w:Action>
  </s:Header>
  <s:Body>
    <rsp:Shell xmlns:rsp="http://schemas.microsoft.com/wbem/wsman/1/windows/shell">
      <rsp:Environment>
        <rsp:Variable Name="WINRM_CLIENT">pwt-migration</rsp:Variable>
      </rsp:Environment>
      <rsp:WorkingDirectory>%USERPROFILE%</rsp:WorkingDirectory>
      <rsp:IdleTimeOut>PT60.000S</rsp:IdleTimeOut>
    </rsp:Shell>
  </s:Body>
</s:Envelope>`;

    const response = await this.request(envelope);
    const shellIdMatch = /<rsp:ShellId>([^<]+)<\/rsp:ShellId>/.exec(response);
    if (!shellIdMatch) throw new Error('Failed to extract ShellId from WinRM Create response');
    return shellIdMatch[1];
  }

  async executeCommand(shellId: string, command: string): Promise<string> {
    const escapedCmd = command.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const envelope = `
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"
            xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
            xmlns:w="http://schemas.dmtf.org/wbem/wsman/1/wsman.xsd"
            xmlns:p="http://schemas.microsoft.com/wbem/wsman/1/wsman.xsd"
            xmlns:rsp="http://schemas.microsoft.com/wbem/wsman/1/windows/shell">
  <s:Header>
    <a:To>${this.baseUrl}</a:To>
    <w:ResourceURI s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/cmd</w:ResourceURI>
    <a:ReplyTo><a:Address s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:Address></a:ReplyTo>
    <w:MaxEnvelopeSize s:mustUnderstand="true">153600</w:MaxEnvelopeSize>
    <a:MessageID>uuid:${randomUUID()}</a:MessageID>
    <w:Locale xml:lang="en-US" s:mustUnderstand="false"/>
    <p:DataLocale xml:lang="en-US" s:mustUnderstand="false"/>
    <w:OperationTimeout>PT${Math.floor(this.opts.timeoutMs / 1000)}.000S</w:OperationTimeout>
    <w:Action s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Command</w:Action>
    <w:SelectorSet><w:Selector Name="ShellId">${shellId}</w:Selector></w:SelectorSet>
  </s:Header>
  <s:Body>
    <rsp:CommandLine>
      <rsp:Command>powershell.exe</rsp:Command>
      <rsp:Arguments>-NonInteractive -NoProfile -ExecutionPolicy Bypass -Command "${escapedCmd}"</rsp:Arguments>
    </rsp:CommandLine>
  </s:Body>
</s:Envelope>`;

    const response = await this.request(envelope);
    const cmdIdMatch = /<rsp:CommandId>([^<]+)<\/rsp:CommandId>/.exec(response);
    if (!cmdIdMatch) throw new Error('Failed to extract CommandId from WinRM Command response');
    return cmdIdMatch[1];
  }

  async receiveOutput(shellId: string, commandId: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const chunks: string[] = [];
    const errChunks: string[] = [];
    let exitCode = 0;
    let done = false;

    while (!done) {
      const envelope = `
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"
            xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
            xmlns:w="http://schemas.dmtf.org/wbem/wsman/1/wsman.xsd"
            xmlns:p="http://schemas.microsoft.com/wbem/wsman/1/wsman.xsd"
            xmlns:rsp="http://schemas.microsoft.com/wbem/wsman/1/windows/shell">
  <s:Header>
    <a:To>${this.baseUrl}</a:To>
    <w:ResourceURI s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/cmd</w:ResourceURI>
    <a:ReplyTo><a:Address s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:Address></a:ReplyTo>
    <w:MaxEnvelopeSize s:mustUnderstand="true">${this.opts.maxOutputSizeKb * 1024}</w:MaxEnvelopeSize>
    <a:MessageID>uuid:${randomUUID()}</a:MessageID>
    <w:Locale xml:lang="en-US" s:mustUnderstand="false"/>
    <p:DataLocale xml:lang="en-US" s:mustUnderstand="false"/>
    <w:OperationTimeout>PT${Math.floor(this.opts.timeoutMs / 1000)}.000S</w:OperationTimeout>
    <w:Action s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Receive</w:Action>
    <w:SelectorSet><w:Selector Name="ShellId">${shellId}</w:Selector></w:SelectorSet>
  </s:Header>
  <s:Body>
    <rsp:Receive><rsp:DesiredStream CommandId="${commandId}">stdout stderr</rsp:DesiredStream></rsp:Receive>
  </s:Body>
</s:Envelope>`;

      const response = await this.request(envelope);

      const stdoutMatches = response.matchAll(/<rsp:Stream Name="stdout" CommandId="[^"]*">([^<]*)<\/rsp:Stream>/g);
      for (const m of stdoutMatches) {
        if (m[1]) chunks.push(Buffer.from(m[1], 'base64').toString('utf-8'));
      }

      const stderrMatches = response.matchAll(/<rsp:Stream Name="stderr" CommandId="[^"]*">([^<]*)<\/rsp:Stream>/g);
      for (const m of stderrMatches) {
        if (m[1]) errChunks.push(Buffer.from(m[1], 'base64').toString('utf-8'));
      }

      const exitCodeMatch = /<rsp:ExitCode>(\d+)<\/rsp:ExitCode>/.exec(response);
      if (exitCodeMatch) {
        exitCode = parseInt(exitCodeMatch[1], 10);
        done = true;
      }

      const stateMatch = /<rsp:CommandState CommandId="[^"]*" State="([^"]*)"/.exec(response);
      if (stateMatch?.includes('Done')) done = true;
      else if (!exitCodeMatch) await new Promise((r) => setTimeout(r, 100));
    }

    return {
      stdout: chunks.join(''),
      stderr: errChunks.join(''),
      exitCode,
    };
  }

  async deleteShell(shellId: string): Promise<void> {
    const envelope = `
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"
            xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
            xmlns:w="http://schemas.dmtf.org/wbem/wsman/1/wsman.xsd"
            xmlns:p="http://schemas.microsoft.com/wbem/wsman/1/wsman.xsd">
  <s:Header>
    <a:To>${this.baseUrl}</a:To>
    <w:ResourceURI s:mustUnderstand="true">http://schemas.microsoft.com/wbem/wsman/1/windows/shell/cmd</w:ResourceURI>
    <a:ReplyTo><a:Address s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:Address></a:ReplyTo>
    <a:MessageID>uuid:${randomUUID()}</a:MessageID>
    <w:Locale xml:lang="en-US" s:mustUnderstand="false"/>
    <p:DataLocale xml:lang="en-US" s:mustUnderstand="false"/>
    <w:Action s:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/09/transfer/Delete</w:Action>
    <w:SelectorSet><w:Selector Name="ShellId">${shellId}</w:Selector></w:SelectorSet>
  </s:Header>
  <s:Body/>
</s:Envelope>`;
    try {
      await this.request(envelope);
    } catch {
      // Best-effort cleanup — don't throw on delete failure
    }
  }

  async executePowerShell(script: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    let shellId: string | undefined;
    try {
      shellId = await this.createShell();
      const commandId = await this.executeCommand(shellId, script);
      const result = await this.receiveOutput(shellId, commandId);
      return result;
    } finally {
      if (shellId) await this.deleteShell(shellId);
    }
  }

  static fromCredentials(opts: {
    hostAddress: string;
    username: string;
    password: string;
    domain?: string;
    port?: number;
    useHttps?: boolean;
    timeoutSeconds?: number;
    verifyCert?: boolean;
  }): WinRmClient {
    return new WinRmClient({
      host: opts.hostAddress,
      scheme: opts.useHttps ? 'https' : 'http',
      port: opts.port ?? (opts.useHttps ? 5986 : 5985),
      username: opts.username,
      password: opts.password,
      domain: opts.domain ?? '',
      auth: 'ntlm',
      timeoutMs: (opts.timeoutSeconds ?? 30) * 1000,
      verifyCert: opts.verifyCert ?? true,
    });
  }
}
