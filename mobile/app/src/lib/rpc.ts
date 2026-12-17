import { mobileBridge, type ConnectionInfo } from './bridge';
import { mockBackend } from './mockBackend';
import type {
  Account,
  AccountImportPreview,
  AccountImportResult,
  AccountInput,
  AccountPatch,
  AIEvent,
  AppliedLabel,
  AttachmentInfo,
  AuthProvider,
  CheckReport,
  ContactCompletion,
  Conversation,
  Draft,
  DraftAttachment,
  Folder,
  GodwitEvent,
  Identity,
  Label,
  LabelInput,
  MailView,
  Message,
  MessageSummary,
  ModelService,
  ModelServiceInput,
  OAuthClient,
  OutboxItem,
  Rule,
  SavedView,
  SearchQuery,
  ServiceCheck,
  Settings,
  Signature,
  SignaturePatch,
  SkillInfo,
  SkillTarget,
  Thread,
  ThreadPage,
  TranslatorInfo,
  UploadResult,
  ViewContents,
  WitEvent,
} from '../types/godwit';

export interface RpcErrorData {
  code?: string;
  detail?: unknown;
  cause?: string;
}

export class RpcError extends Error {
  readonly code: number;
  readonly data?: RpcErrorData;

  constructor(code: number, message: string, data?: RpcErrorData) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

interface JsonRpcResponse<T> {
  jsonrpc: '2.0';
  id: number | string;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: RpcErrorData;
  };
}

export interface StreamHandlers<T> {
  onOpen?: () => void;
  onMessage: (data: T) => void;
  onError?: (err: Error) => void;
  onEnd?: () => void;
}

export class GodwitRpcClient {
  private nextId = 1;
  private conn: ConnectionInfo | null = null;
  private fetchImpl: typeof fetch;

  constructor(fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...args) => globalThis.fetch(...args));
  }

  setConnection(conn: ConnectionInfo | null): void {
    this.conn = conn;
  }

  getConnection(): ConnectionInfo | null {
    return this.conn;
  }

  async ensureConnected(): Promise<ConnectionInfo> {
    if (!this.conn) {
      this.conn = await mobileBridge.getConnectionInfo();
    }
    return this.conn;
  }

  getBaseUrl(): string {
    if (!this.conn || this.conn.mode === 'mock' || !this.conn.port) {
      return '';
    }
    return `http://127.0.0.1:${this.conn.port}`;
  }

  async health(): Promise<{ ok: boolean; version: string }> {
    const conn = await this.ensureConnected();
    if (conn.mode === 'mock') {
      return { ok: true, version: conn.version };
    }
    const res = await this.fetchImpl(`${this.getBaseUrl()}/health`);
    if (!res.ok) {
      throw new Error(`Health check failed (${res.status})`);
    }
    return (await res.json()) as { ok: boolean; version: string };
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    let conn = await this.ensureConnected();
    if (conn.mode === 'mock') {
      return (await mockBackend.call(method, params)) as T;
    }

    const execute = async (activeConn: ConnectionInfo): Promise<Response> => {
      const id = this.nextId++;
      return this.fetchImpl(`http://127.0.0.1:${activeConn.port}/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeConn.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method,
          params,
        }),
      });
    };

    let res: Response;
    try {
      res = await execute(conn);
    } catch (err) {
      // On native mobile shells, the embedded Go engine may stop while backgrounded
      // and bind a fresh loopback port when woken. Re-fetch ConnectionInfo once.
      if (conn.mode === 'native') {
        mobileBridge.resetCache();
        conn = await mobileBridge.getConnectionInfo();
        this.conn = conn;
        if (conn.mode === 'mock') {
          return (await mockBackend.call(method, params)) as T;
        }
        res = await execute(conn);
      } else {
        throw err;
      }
    }

    if (res.status === 401) {
      throw new RpcError(401, 'Unauthorized: invalid engine bearer token');
    }
    if (!res.ok) {
      throw new RpcError(res.status, `RPC HTTP error ${res.status}`);
    }

    const payload = (await res.json()) as JsonRpcResponse<T>;
    if (payload.error) {
      throw new RpcError(payload.error.code, payload.error.message, payload.error.data);
    }
    return payload.result as T;
  }

  /**
   * Streams SSE from POST /rpc/stream (with Bearer auth header) or falls back to mockBackend.
   * Returns a cancel function that immediately aborts the underlying HTTP stream.
   */
  stream<T = unknown>(method: string, params: unknown[], handlers: StreamHandlers<T>): () => void {
    const controller = new AbortController();
    let mockCancel: (() => void) | null = null;
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let active = true;

    const start = async () => {
      try {
        const conn = await this.ensureConnected();
        if (!active) return;
        if (conn.mode === 'mock') {
          handlers.onOpen?.();
          mockCancel = mockBackend.stream(
            method,
            params,
            (d) => handlers.onMessage(d as T),
            () => handlers.onEnd?.(),
          );
          return;
        }

        const res = await this.fetchImpl(`${this.getBaseUrl()}/rpc/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${conn.token}`,
          },
          body: JSON.stringify({ method, params }),
          signal: controller.signal,
        });

        if (res.status === 401) {
          throw new RpcError(401, 'Unauthorized stream request');
        }
        if (!res.ok || !res.body) {
          let detail = `Stream HTTP error ${res.status}`;
          try {
            const errJson = (await res.json()) as { error?: { message?: string }; message?: string };
            detail = errJson?.error?.message || errJson?.message || detail;
          } catch {
            // ignore non-JSON body
          }
          throw new RpcError(res.status, detail);
        }

        const reader = res.body.getReader();
        activeReader = reader;
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        let dataLines: string[] = [];

        const flushFrame = () => {
          if (dataLines.length === 0) {
            currentEvent = 'message';
            return;
          }
          const rawData = dataLines.join('\n');
          const evType = currentEvent;
          currentEvent = 'message';
          dataLines = [];

          if (evType === 'open') {
            handlers.onOpen?.();
            return;
          }
          if (evType === 'end') {
            handlers.onEnd?.();
            return;
          }
          if (evType === 'error') {
            try {
              const parsed = JSON.parse(rawData) as { code?: number; message?: string; data?: RpcErrorData };
              handlers.onError?.(new RpcError(parsed.code ?? -32603, parsed.message ?? 'Stream error', parsed.data));
            } catch {
              handlers.onError?.(new Error(rawData || 'Stream error'));
            }
            return;
          }
          try {
            handlers.onMessage(JSON.parse(rawData) as T);
          } catch (err) {
            handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
          }
        };

        try {
          while (active) {
            const { done, value } = await reader.read();
            if (done) {
              if (buffer.trim().length > 0) {
                const remaining = buffer.split(/\r?\n/);
                for (const line of remaining) {
                  if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
                  else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
                }
                flushFrame();
              }
              if (active) {
                handlers.onEnd?.();
              }
              break;
            }

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              if (line === '') {
                flushFrame();
              } else if (line.startsWith(':')) {
                // SSE comment / heartbeat ping
              } else if (line.startsWith('event:')) {
                currentEvent = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
          }
        } finally {
          activeReader = null;
          try {
            reader.releaseLock();
          } catch {
            // already released
          }
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    void start();

    return () => {
      active = false;
      controller.abort();
      if (activeReader) {
        void activeReader.cancel().catch(() => {});
        activeReader = null;
      }
      mockCancel?.();
    };
  }

  buildImageUrl(rawSrc: string): string {
    if (!this.conn || this.conn.mode === 'mock' || !this.conn.port) {
      return rawSrc;
    }
    const qs = new URLSearchParams({ url: rawSrc, token: this.conn.token });
    return `${this.getBaseUrl()}/media/image?${qs.toString()}`;
  }

  buildAttachmentUrl(attachmentId: number, download = false): string {
    if (!this.conn || this.conn.mode === 'mock' || !this.conn.port) {
      return `#mock-attachment-${attachmentId}`;
    }
    const qs = new URLSearchParams({
      id: String(attachmentId),
      token: this.conn.token,
      download: download ? '1' : '0',
    });
    return `${this.getBaseUrl()}/media/attachment?${qs.toString()}`;
  }

  buildAvatarUrl(params: { addr?: string; msgId?: number }): string {
    if (!this.conn || this.conn.mode === 'mock') {
      return '';
    }
    const qs = new URLSearchParams({ token: this.conn.token });
    if (params.msgId && params.msgId > 0) {
      qs.set('msg', String(params.msgId));
    } else if (params.addr && params.addr.trim()) {
      qs.set('addr', params.addr.trim());
    } else {
      return '';
    }
    return `${this.getBaseUrl()}/media/avatar?${qs.toString()}`;
  }

  buildAccountIconUrl(accountId: number): string {
    if (!this.conn || this.conn.mode === 'mock' || accountId <= 0) {
      return '';
    }
    const qs = new URLSearchParams({
      id: String(accountId),
      token: this.conn.token,
    });
    return `${this.getBaseUrl()}/media/account-icon?${qs.toString()}`;
  }

  async uploadFile(file: File): Promise<UploadResult> {
    const conn = await this.ensureConnected();
    if (conn.mode === 'mock') {
      return mockBackend.uploadFile(file);
    }
    const formData = new FormData();
    formData.append('file', file, file.name);
    const res = await this.fetchImpl(`${this.getBaseUrl()}/media/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conn.token}`,
      },
      body: formData,
    });
    if (res.status === 401) {
      throw new RpcError(401, 'Unauthorized file upload');
    }
    if (!res.ok) {
      throw new RpcError(res.status, `Upload failed (${res.status})`);
    }
    return (await res.json()) as UploadResult;
  }

  // ---- Typed RPC Convenience Methods (exact *core.Service signatures) ----

  listAccounts = () => this.call<Account[]>('ListAccounts');
  listProviders = () => this.call<AuthProvider[]>('ListProviders');
  detectProvider = (email: string) => this.call<[AuthProvider, string]>('DetectProvider', [email]);
  checkAccount = (input: AccountInput) => this.call<CheckReport>('CheckAccount', [input]);
  addAccount = (input: AccountInput) => this.call<Account>('AddAccount', [input]);
  updateAccount = (id: number, patch: AccountPatch) => this.call<Account>('UpdateAccount', [id, patch]);
  removeAccount = (id: number) => this.call<null>('RemoveAccount', [id]);
  reorderAccounts = (ids: number[]) => this.call<null>('ReorderAccounts', [ids]);
  exportAccounts = () => this.call<string>('ExportAccounts');
  previewAccountImport = (base64Json: string) => this.call<AccountImportPreview>('PreviewAccountImport', [base64Json]);
  importAccounts = (base64Json: string) => this.call<AccountImportResult>('ImportAccounts', [base64Json]);
  listIdentities = (accountId: number) => this.call<Identity[]>('ListIdentities', [accountId]);

  beginOAuth = (providerId: string, loginHint = '', client: OAuthClient = {}) =>
    this.call<[string, string]>('BeginOAuth', [providerId, loginHint, client]);
  awaitOAuth = (flowId: string) => this.call<string>('AwaitOAuth', [flowId]);
  cancelOAuth = (flowId: string) => this.call<null>('CancelOAuth', [flowId]);

  listFolders = (accountId: number) => this.call<Folder[]>('ListFolders', [accountId]);
  listThreads = (view: MailView, cursor = '', limit = 40) =>
    this.call<ThreadPage>('ListThreads', [view, cursor, limit]);
  getThread = (threadId: number) => this.call<Thread>('GetThread', [threadId]);
  getMessage = (messageId: number, loadRemoteImages = false) =>
    this.call<Message>('GetMessage', [messageId, loadRemoteImages]);
  syncNow = (accountId = 0) => this.call<null>('SyncNow', [accountId]);
  searchWith = (q: SearchQuery, limit = 50) => this.call<MessageSummary[]>('SearchWith', [q, limit]);

  setFlags = (ids: number[], add: string[], remove: string[]) =>
    this.call<null>('SetFlags', [ids, add, remove]);
  archiveMessages = (ids: number[], folderId = 0) =>
    this.call<unknown>('ArchiveMessages', [ids, folderId]);
  archiveThreads = (threadIds: number[]) =>
    this.call<unknown>('ArchiveThreads', [threadIds]);
  deleteMessages = (ids: number[]) => this.call<null>('Delete', [ids]);
  moveMessages = (ids: number[], folderId: number) => this.call<null>('Move', [ids, folderId]);
  markAllAsRead = (view: MailView) => this.call<number>('MarkAllAsRead', [view]);
  trustImageSender = (from: string) => this.call<null>('TrustImageSender', [from]);
  getAttachment = (attachmentId: number) =>
    this.call<[string, AttachmentInfo]>('GetAttachment', [attachmentId]);

  listDrafts = (accountId = 0) => this.call<Draft[]>('ListDrafts', [accountId]);
  newDraft = (accountId: number, mode = 'new', sourceMessageId = 0) =>
    this.call<Draft>('NewDraft', [accountId, mode, sourceMessageId]);
  saveDraft = (draft: Draft) => this.call<Draft>('SaveDraft', [draft]);
  deleteDraft = (draftId: number) => this.call<null>('DeleteDraft', [draftId]);
  addAttachment = (draftId: number, srcPath: string, inline = false) =>
    this.call<DraftAttachment>('AddAttachment', [draftId, srcPath, inline]);
  removeAttachment = (draftId: number, attachmentId: number) =>
    this.call<null>('RemoveAttachment', [draftId, attachmentId]);
  sendDraft = (draftId: number) => this.call<null>('Send', [draftId]);
  sendLater = (draftId: number, revision: number, atIso: string, digest = '') =>
    this.call<null>('SendLater', [draftId, revision, atIso, digest]);
  listOutbox = (accountId = 0) => this.call<OutboxItem[]>('ListOutbox', [accountId]);
  cancelOutbox = (id: number) => this.call<null>('CancelOutbox', [id]);
  completeContacts = (query: string, limit = 8) =>
    this.call<ContactCompletion[]>('CompleteContacts', [query, limit]);

  listLabels = () => this.call<Label[]>('ListLabels');
  messageLabels = (ids: number[]) => this.call<Record<number, AppliedLabel[]>>('MessageLabels', [ids]);
  createLabel = (input: LabelInput) => this.call<Label>('CreateLabel', [input]);
  updateLabel = (id: number, input: LabelInput) => this.call<Label>('UpdateLabel', [id, input]);
  deleteLabel = (id: number) => this.call<null>('DeleteLabel', [id]);
  setLabel = (messageIds: number[], labelId: number, on: boolean) =>
    this.call<null>('SetLabel', [messageIds, labelId, on]);

  savedViews = () => this.call<SavedView[]>('SavedViews');
  saveView = (v: SavedView) => this.call<number>('SaveView', [v]);
  deleteView = (id: number) => this.call<null>('DeleteView', [id]);
  viewContents = (id: number, limit = 40) => this.call<ViewContents>('ViewContents', [id, limit]);

  rules = () => this.call<Rule[]>('Rules');
  saveRule = (r: Rule) => this.call<number>('SaveRule', [r]);
  deleteRule = (id: number) => this.call<null>('DeleteRule', [id]);
  setRuleEnabled = (id: number, on: boolean) => this.call<null>('SetRuleEnabled', [id, on]);
  runRuleOnExisting = (ruleId: number) => this.call<number>('RunRuleOnExisting', [ruleId]);

  listSignatures = () => this.call<Signature[]>('ListSignatures');
  createSignature = (name: string) => this.call<Signature>('CreateSignature', [name]);
  updateSignature = (id: number, patch: SignaturePatch) =>
    this.call<Signature>('UpdateSignature', [id, patch]);
  deleteSignature = (id: number) => this.call<null>('DeleteSignature', [id]);

  listModelServices = () => this.call<ModelService[]>('ListModelServices');
  addModelService = (input: ModelServiceInput) =>
    this.call<ModelService>('AddModelService', [input]);
  updateModelService = (id: number, input: ModelServiceInput) =>
    this.call<ModelService>('UpdateModelService', [id, input]);
  removeModelService = (id: number) => this.call<null>('RemoveModelService', [id]);
  checkModelService = (id: number, input: ModelServiceInput) =>
    this.call<ServiceCheck>('CheckModelService', [id, input]);
  listTranslators = () => this.call<TranslatorInfo[]>('ListTranslators');
  listSkills = () => this.call<SkillInfo[]>('ListSkills');

  listConversations = (kind = 'ask') => this.call<Conversation[]>('ListConversations', [kind]);
  newConversation = (kind = 'ask', draftId = 0) =>
    this.call<Conversation>('NewConversation', [kind, draftId]);
  getConversation = (id: number) => this.call<Conversation>('GetConversation', [id]);
  deleteConversation = (id: number) => this.call<null>('DeleteConversation', [id]);
  cancelRun = (runId: number) => this.call<null>('CancelRun', [runId]);
  resolveApproval = (id: number, accept: boolean) =>
    this.call<null>('ResolveApproval', [id, accept]);

  getSettings = () => this.call<Settings>('GetSettings');
  setSettings = (st: Settings) => this.call<Settings>('SetSettings', [st]);
  imageCacheSize = () => this.call<number>('ImageCacheSize');
  clearImageCache = () => this.call<null>('ClearImageCache');

  subscribeEvents = (handlers: StreamHandlers<GodwitEvent>) =>
    this.stream<GodwitEvent>('Subscribe', [], handlers);
  runSkill = (name: string, target: SkillTarget, handlers: StreamHandlers<AIEvent>) =>
    this.stream<AIEvent>('RunSkill', [name, target], handlers);
  askWit = (conversationId: number, input: string, quoted: number[], handlers: StreamHandlers<WitEvent>) =>
    quoted.length > 0
      ? this.stream<WitEvent>('AskWith', [conversationId, input, quoted], handlers)
      : this.stream<WitEvent>('Ask', [conversationId, input], handlers);
}

export const rpc = new GodwitRpcClient();
