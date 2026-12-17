import type {
  Account,
  AccountImportPreview,
  AccountImportResult,
  AccountInput,
  AccountPatch,
  AIEvent,
  AppliedLabel,
  AuthProvider,
  CheckReport,
  ContactCompletion,
  Conversation,
  Draft,
  Folder,
  Label,
  LabelInput,
  MailView,
  Message,
  MessageSummary,
  ModelService,
  ModelServiceInput,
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
  ThreadSummary,
  TranslatorInfo,
  UploadResult,
  ViewContents,
  WitEvent,
} from '../types/godwit';

const now = Date.now();
const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();

class MockBackend {
  accounts: Account[] = [
    {
      ID: 1,
      Email: 'alex@godwit.email',
      Name: 'Alex Chen',
      Alias: 'Work',
      Signature: '<p>Best,<br/>Alex Chen</p>',
      Username: 'alex@godwit.email',
      SignatureID: 1,
      IsDefault: true,
      AuthType: 'oauth',
      Status: 'ok',
      Receiving: { Protocol: 'imap', Host: 'imap.gmail.com', Port: 993, Security: 'tls', Auth: 'oauth' },
      Sending: { Protocol: 'smtp', Host: 'smtp.gmail.com', Port: 465, Security: 'tls', Auth: 'oauth' },
      Provider: 'gmail',
      Position: 0,
    },
    {
      ID: 2,
      Email: 'alex.personal@outlook.com',
      Name: 'Alex Personal',
      Alias: 'Personal',
      Signature: '',
      Username: 'alex.personal@outlook.com',
      SignatureID: 0,
      IsDefault: false,
      AuthType: 'password',
      Status: 'ok',
      Receiving: { Protocol: 'imap', Host: 'outlook.office365.com', Port: 993, Security: 'tls', Auth: 'password' },
      Sending: { Protocol: 'smtp', Host: 'smtp.office365.com', Port: 587, Security: 'starttls', Auth: 'password' },
      Provider: 'outlook',
      Position: 1,
    },
  ];

  folders: Folder[] = [
    { ID: 101, AccountID: 1, Name: 'INBOX', Role: 'inbox', Unread: 2, Total: 14 },
    { ID: 102, AccountID: 1, Name: 'Sent', Role: 'sent', Unread: 0, Total: 28 },
    { ID: 103, AccountID: 1, Name: 'Drafts', Role: 'drafts', Unread: 0, Total: 1 },
    { ID: 104, AccountID: 1, Name: 'Archive', Role: 'archive', Unread: 0, Total: 62 },
    { ID: 105, AccountID: 1, Name: 'Trash', Role: 'trash', Unread: 0, Total: 3 },
    { ID: 201, AccountID: 2, Name: 'INBOX', Role: 'inbox', Unread: 1, Total: 9 },
    { ID: 202, AccountID: 2, Name: 'Sent', Role: 'sent', Unread: 0, Total: 7 },
    { ID: 203, AccountID: 2, Name: 'Archive', Role: 'archive', Unread: 0, Total: 15 },
    { ID: 204, AccountID: 2, Name: 'Trash', Role: 'trash', Unread: 0, Total: 1 },
  ];

  labels: Label[] = [
    { ID: 1, Slug: 'important', Name: 'Important', Description: 'High priority work', Color: '#ef4444', Icon: 'star', Builtin: true, Position: 0, Count: 2, Unread: 1 },
    { ID: 2, Slug: 'finance', Name: 'Finance', Description: 'Invoices & receipts', Color: '#10b981', Icon: 'receipt', Builtin: false, Position: 1, Count: 1, Unread: 1 },
    { ID: 3, Slug: 'product', Name: 'Product', Description: 'Roadmap & design reviews', Color: '#3b82f6', Icon: 'sparkles', Builtin: false, Position: 2, Count: 1, Unread: 0 },
  ];

  messageLabels: Record<number, AppliedLabel[]> = {
    1001: [{ ID: 1, Slug: 'important', Name: 'Important', Color: '#ef4444' }],
    1002: [{ ID: 2, Slug: 'finance', Name: 'Finance', Color: '#10b981' }],
    1003: [{ ID: 3, Slug: 'product', Name: 'Product', Color: '#3b82f6' }],
  };

  messages: Message[] = [
    {
      ID: 1001,
      ThreadID: 501,
      FolderID: 101,
      FolderIDs: [101],
      Subject: 'Q4 Mobile Launch Readiness & iOS/Android Checklist',
      From: 'Sarah Lin <sarah@godwit.email>',
      FromName: 'Sarah Lin',
      Snippet: 'Hi Alex, the Android APK and iOS Simulator builds are looking great. Can we review the offline sync benchmarks tomorrow?',
      To: ['alex@godwit.email'],
      Cc: ['eng-mobile@godwit.email'],
      Date: hoursAgo(1),
      Flags: ['\\Flagged'],
      HasAttachments: true,
      Security: { Status: 'verified', Summary: 'DKIM & DMARC passed' },
      HTML: `<div style="font-family: -apple-system, sans-serif;">
        <div style="background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%); color: #fff; padding: 16px 20px; border-radius: 10px; margin-bottom: 16px;">
          <h2 style="margin: 0 0 4px 0; font-size: 18px;">Godwit Mobile v1.0 Launch</h2>
          <p style="margin: 0; opacity: 0.9; font-size: 13px;">Embedded Go Engine + Capacitor Native Shells</p>
        </div>
        <p>Hi Alex,</p>
        <p>The Android APK and iOS Simulator builds are looking great. Key milestones completed:</p>
        <ul>
          <li><strong>Offline SQLite + FTS5</strong> local search under 15ms</li>
          <li><strong>Keychain / Keystore</strong> credential isolation</li>
          <li><strong>Wit AI</strong> streaming assistant &amp; privacy masking</li>
        </ul>
        <p>Can we review the offline sync benchmarks tomorrow at 10:00 AM?</p>
        <p>Best,<br/>Sarah</p>
      </div>`,
      Text: 'Hi Alex, the Android APK and iOS Simulator builds are looking great. Can we review the offline sync benchmarks tomorrow at 10:00 AM?',
      RemoteImagesBlocked: 0,
      TrackersBlocked: 1,
      InJunk: false,
      Attachments: [
        { ID: 9001, Filename: 'Mobile-Launch-Checklist.pdf', ContentType: 'application/pdf', Size: 248320, Inline: false },
        { ID: 9002, Filename: 'Sync-Benchmarks.csv', ContentType: 'text/csv', Size: 14200, Inline: false },
      ],
    },
    {
      ID: 1002,
      ThreadID: 502,
      FolderID: 101,
      FolderIDs: [101],
      Subject: 'Invoice #INV-2026-1217 — Cloud GPU Compute',
      From: 'Billing <billing@cloudcompute.io>',
      FromName: 'CloudCompute Billing',
      Snippet: 'Your monthly invoice for December 2026 ($128.40) is ready. Auto-pay will process on Dec 24.',
      To: ['alex@godwit.email'],
      Date: hoursAgo(4),
      Flags: [],
      HasAttachments: true,
      Security: { Status: 'verified', Summary: 'SPF/DKIM verified' },
      HTML: `<div><p>Hello Alex,</p><p>Your monthly invoice <strong>#INV-2026-1217</strong> for <strong>$128.40</strong> is ready.</p><p>Auto-pay is scheduled for December 24, 2026.</p></div>`,
      Text: 'Hello Alex, Your monthly invoice #INV-2026-1217 for $128.40 is ready.',
      RemoteImagesBlocked: 2,
      TrackersBlocked: 2,
      InJunk: false,
      Attachments: [
        { ID: 9003, Filename: 'INV-2026-1217.pdf', ContentType: 'application/pdf', Size: 92400, Inline: false },
      ],
    },
    {
      ID: 1003,
      ThreadID: 503,
      FolderID: 101,
      FolderIDs: [101],
      Subject: 'Design Feedback: Dark Mode Contrast Tokens',
      From: 'Mina Park <mina@designstudio.co>',
      FromName: 'Mina Park',
      Snippet: 'I updated the email reader dark-mode contrast rules so gradient cards remain legible on OLED displays.',
      To: ['alex@godwit.email'],
      Date: hoursAgo(18),
      Flags: ['\\Seen'],
      HasAttachments: false,
      Security: { Status: 'verified', Summary: 'Authenticated' },
      HTML: `<div><p>Hi team,</p><p>I updated the email reader dark-mode contrast rules so gradient cards remain legible on OLED displays. Let me know what you think!</p></div>`,
      Text: 'Hi team, I updated the email reader dark-mode contrast rules so gradient cards remain legible on OLED displays.',
      RemoteImagesBlocked: 0,
      TrackersBlocked: 0,
      InJunk: false,
      Attachments: [],
    },
    {
      ID: 2001,
      ThreadID: 504,
      FolderID: 201,
      FolderIDs: [201],
      Subject: 'Flight Confirmation: SFO -> NRT (NH007)',
      From: 'ANA Reservations <confirm@ana.co.jp>',
      FromName: 'ANA Reservations',
      Snippet: 'Your upcoming flight NH007 departing San Francisco is confirmed. Online check-in opens 24 hours prior.',
      To: ['alex.personal@outlook.com'],
      Date: hoursAgo(6),
      Flags: ['\\Flagged'],
      HasAttachments: false,
      Security: { Status: 'verified', Summary: 'Verified airline sender' },
      HTML: `<div><h3>Flight Confirmation — NH007</h3><p>Passenger: Alex Chen</p><p>Route: SFO → NRT</p><p>Status: <strong>Confirmed</strong></p></div>`,
      Text: 'Flight Confirmation — NH007. SFO -> NRT. Status: Confirmed.',
      RemoteImagesBlocked: 0,
      TrackersBlocked: 0,
      InJunk: false,
      Attachments: [],
    },
  ];

  drafts: Draft[] = [
    {
      ID: 3001,
      AccountID: 1,
      Mode: 'new',
      SourceMessageID: 0,
      To: ['sarah@godwit.email'],
      Cc: [],
      Bcc: [],
      ReplyTo: '',
      Subject: 'Re: Benchmark notes',
      HTML: '<p>Adding my notes from today’s sync profiling run.</p>',
      Attachments: [],
      UpdatedAt: hoursAgo(2),
      Revision: 1,
    },
  ];

  outbox: OutboxItem[] = [];

  savedViews: SavedView[] = [
    {
      ID: 1,
      Name: 'VIP & Work',
      Icon: 'briefcase',
      Revision: 1,
      Unread: 2,
      Doc: {
        version: 1,
        match: 'any',
        conditions: [{ field: 'from', op: 'contains', value: 'godwit.email' }],
        groups: [],
      },
    },
  ];

  rules: Rule[] = [
    {
      ID: 1,
      Enabled: true,
      Background: true,
      Doc: {
        version: 1,
        name: 'Auto-label Invoices',
        trigger: 'incoming',
        match: 'any',
        conditions: [{ field: 'subject', op: 'contains', value: 'Invoice' }],
        actions: [{ kind: 'label', label: 'finance' }],
      },
    },
  ];

  signatures: Signature[] = [
    { ID: 1, Name: 'Work Default', HTML: '<p>Best regards,<br/><strong>Alex Chen</strong></p>', Accounts: [1] },
    { ID: 2, Name: 'Mobile Short', HTML: '<p>Sent from Godwit Mobile</p>', Accounts: [] },
  ];

  modelServices: ModelService[] = [
    {
      ID: 1,
      Name: 'OpenAI',
      Kind: 'openai',
      BaseURL: 'https://api.openai.com/v1',
      Provider: 'openai',
      Slug: 'openai',
      Models: ['gpt-4.1', 'gpt-4.1-mini'],
      JudgeFormat: 'decisions',
      JudgeModel: 'gpt-4.1-mini',
      HasKey: true,
      Version: 1,
    },
    {
      ID: 2,
      Name: 'Local Ollama',
      Kind: 'openai',
      BaseURL: 'http://192.168.1.50:11434/v1',
      Provider: 'other',
      Slug: 'ollama',
      Models: ['qwen2.5:14b', 'llama3.3'],
      JudgeFormat: '',
      JudgeModel: '',
      HasKey: false,
      Version: 1,
    },
  ];

  conversations: Conversation[] = [
    {
      ID: 1,
      Kind: 'ask',
      Title: 'Morning Inbox Triage',
      Model: 'openai/gpt-4.1',
      UpdatedAt: hoursAgo(1),
      Turns: [
        {
          ID: 't1',
          Question: 'Summarize my unread emails today.',
          Text: 'You have **3 unread emails**:\n\n1. **Sarah Lin** — Q4 Mobile Launch Readiness checklist (includes 2 attachments, asking to review benchmarks at 10:00 AM tomorrow).\n2. **CloudCompute Billing** — December invoice #INV-2026-1217 for $128.40 (auto-pay Dec 24).\n3. **ANA Reservations** — Flight NH007 SFO → NRT confirmed.',
          Asked: hoursAgo(1),
          Answered: hoursAgo(1),
        },
      ],
    },
  ];

  skills: SkillInfo[] = [
    { Name: 'summarize', DisplayName: 'Summarize Mail', Description: 'Generate key points and action items', Builtin: true, Enabled: true },
    { Name: 'translate', DisplayName: 'Translate Mail', Description: 'Translate into reading language', Builtin: true, Enabled: true },
    { Name: 'reply-draft', DisplayName: 'Draft Reply', Description: 'Prepare a polite reply draft', Builtin: true, Enabled: true },
  ];

  settings: Settings = {
    Theme: 'system',
    UILanguage: 'zh-Hans',
    ReadingLanguage: 'zh-Hans',
    NotifyNewMail: true,
    NotifyPreview: true,
    ThreadView: true,
    DefaultModel: 'openai/gpt-4.1',
    SmallModel: 'openai/gpt-4.1-mini',
    Translator: '',
    JudgeService: 'openai',
    Masking: true,
    MaskCategories: {
      Secrets: { Enabled: true, Action: 'mask' },
      IDs: { Enabled: true, Action: 'mask' },
      Codes: { Enabled: true, Action: 'mask' },
      Phones: { Enabled: true, Action: 'mask' },
      Emails: { Enabled: false, Action: 'off' },
      Names: { Enabled: false, Action: 'off' },
    },
    MaskWords: ['CONFIDENTIAL-PROJECT'],
    MaskAllow: ['godwit.email'],
    SecurityWarnings: true,
    VerifiedBadge: true,
    CollapseQuotes: true,
    ImageRetentionDays: 30,
    RemoteImages: 'auto',
    ProxyMode: 'system',
    ProxyURL: '',
  };

  private nextId = 5000;

  private buildThreadSummary(threadId: number): ThreadSummary | null {
    const msgs = this.messages.filter((m) => m.ThreadID === threadId);
    if (msgs.length === 0) return null;
    const latest = msgs[msgs.length - 1];
    const folder = this.folders.find((f) => f.ID === latest.FolderID);
    const unread = msgs.filter((m) => !(m.Flags ?? []).includes('\\Seen')).length;
    const flagged = msgs.filter((m) => (m.Flags ?? []).includes('\\Flagged')).length;
    return {
      ID: threadId,
      AccountID: folder?.AccountID ?? 1,
      Subject: latest.Subject,
      Snippet: latest.Snippet,
      From: latest.From,
      Participants: Array.from(new Set(msgs.map((m) => m.FromName || m.From))),
      Count: msgs.length,
      Unread: unread,
      Flagged: flagged,
      LastDate: latest.Date,
      HasAttachments: msgs.some((m) => m.HasAttachments),
      Security: latest.Security,
    };
  }

  async call(method: string, params: unknown[] = []): Promise<unknown> {
    switch (method) {
      case 'ListAccounts':
        return [...this.accounts].sort((a, b) => a.Position - b.Position);
      case 'ListProviders':
        return [
          { ID: 'gmail', Name: 'Gmail', Domains: ['gmail.com', 'googlemail.com'], OAuth: { ClientID: 'builtin' }, Entries: [{ Protocol: 'imap', Host: 'imap.gmail.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.gmail.com', Port: 465, Security: 'tls' }] },
          { ID: 'outlook', Name: 'Outlook / Microsoft 365', Domains: ['outlook.com', 'hotmail.com', 'live.com'], OAuth: { ClientID: 'builtin' }, Entries: [{ Protocol: 'imap', Host: 'outlook.office365.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.office365.com', Port: 587, Security: 'starttls' }] },
          { ID: 'icloud', Name: 'iCloud Mail', Domains: ['icloud.com', 'me.com'], Entries: [{ Protocol: 'imap', Host: 'imap.mail.me.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.mail.me.com', Port: 587, Security: 'starttls' }] },
          { ID: 'qq', Name: 'QQ Mail', Domains: ['qq.com'], Entries: [{ Protocol: 'imap', Host: 'imap.qq.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.qq.com', Port: 465, Security: 'tls' }] },
        ] satisfies AuthProvider[];
      case 'DetectProvider': {
        const email = String(params[0] ?? '').toLowerCase();
        if (email.endsWith('@gmail.com')) {
          return [{ ID: 'gmail', Name: 'Gmail', OAuth: { ClientID: 'builtin' }, Entries: [{ Protocol: 'imap', Host: 'imap.gmail.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.gmail.com', Port: 465, Security: 'tls' }] }, 'builtin'];
        }
        if (email.endsWith('@outlook.com') || email.endsWith('@hotmail.com')) {
          return [{ ID: 'outlook', Name: 'Outlook', OAuth: { ClientID: 'builtin' }, Entries: [{ Protocol: 'imap', Host: 'outlook.office365.com', Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: 'smtp.office365.com', Port: 587, Security: 'starttls' }] }, 'builtin'];
        }
        const domain = email.split('@')[1] || 'example.com';
        return [{ ID: 'other', Name: 'Custom IMAP/SMTP', Entries: [{ Protocol: 'imap', Host: `imap.${domain}`, Port: 993, Security: 'tls' }, { Protocol: 'smtp', Host: `smtp.${domain}`, Port: 465, Security: 'tls' }] }, 'guess'];
      }
      case 'CheckAccount':
        return { Steps: [{ Name: 'settings', OK: true }, { Name: 'imap', OK: true, Detail: 'Connected' }, { Name: 'smtp', OK: true, Detail: 'Connected' }], Folders: 5 } satisfies CheckReport;
      case 'AddAccount': {
        const input = params[0] as AccountInput;
        const id = ++this.nextId;
        const acc: Account = {
          ID: id,
          Email: input.Email,
          Name: input.Name || input.Email.split('@')[0],
          Alias: input.Alias || '',
          Signature: input.Signature || '',
          Username: input.Username || input.Email,
          SignatureID: 0,
          IsDefault: Boolean(input.IsDefault),
          AuthType: input.OAuthFlowID ? 'oauth' : 'password',
          Status: 'ok',
          Receiving: input.Receiving,
          Sending: input.Sending,
          Provider: input.Provider || 'other',
          Position: this.accounts.length,
        };
        this.accounts.push(acc);
        this.folders.push({ ID: ++this.nextId, AccountID: id, Name: 'INBOX', Role: 'inbox', Unread: 0, Total: 0 });
        return acc;
      }
      case 'UpdateAccount': {
        const [id, patch] = params as [number, AccountPatch];
        const acc = this.accounts.find((a) => a.ID === id);
        if (!acc) throw new Error('account not found');
        if (patch.Name !== undefined) acc.Name = patch.Name;
        if (patch.Alias !== undefined) acc.Alias = patch.Alias;
        if (patch.IsDefault) {
          this.accounts.forEach((a) => { a.IsDefault = a.ID === id; });
        }
        return acc;
      }
      case 'RemoveAccount': {
        const id = Number(params[0]);
        this.accounts = this.accounts.filter((a) => a.ID !== id);
        this.folders = this.folders.filter((f) => f.AccountID !== id);
        return null;
      }
      case 'ReorderAccounts': {
        const ids = (params[0] as number[]) ?? [];
        ids.forEach((id, idx) => {
          const acc = this.accounts.find((a) => a.ID === id);
          if (acc) acc.Position = idx;
        });
        return null;
      }
      case 'BeginOAuth': {
        const provider = String(params[0] ?? 'gmail');
        return [`mock-flow-${Date.now()}`, `mock://oauth/${provider}`];
      }
      case 'AwaitOAuth':
        return 'new.oauth.user@gmail.com';
      case 'CancelOAuth':
        return null;
      case 'ExportAccounts': {
        const payload = JSON.stringify({ version: 1, accounts: this.accounts.map((a) => ({ email: a.Email, name: a.Name, provider: a.Provider, receiving: a.Receiving, sending: a.Sending })) }, null, 2);
        return btoa(unescape(encodeURIComponent(payload)));
      }
      case 'PreviewAccountImport': {
        const b64 = String(params[0] ?? '');
        const decoded = JSON.parse(decodeURIComponent(escape(atob(b64)))) as { accounts?: Array<{ email: string; name?: string; provider?: string }> };
        return {
          accounts: (decoded.accounts ?? []).map((a) => ({
            email: a.email,
            name: a.name,
            provider: a.provider,
            exists: this.accounts.some((ex) => ex.Email === a.email),
          })),
        } satisfies AccountImportPreview;
      }
      case 'ImportAccounts': {
        const b64 = String(params[0] ?? '');
        const decoded = JSON.parse(decodeURIComponent(escape(atob(b64)))) as { accounts?: Array<{ email: string; name?: string; provider?: string }> };
        const imported: Account[] = [];
        const skipped: Array<{ email: string; reason: string }> = [];
        for (const item of decoded.accounts ?? []) {
          if (this.accounts.some((ex) => ex.Email === item.email)) {
            skipped.push({ email: item.email, reason: 'already_exists' });
          } else {
            const acc = (await this.call('AddAccount', [{
              Email: item.email,
              Name: item.name || item.email,
              Provider: item.provider || 'other',
              Receiving: { Protocol: 'imap', Host: 'imap.example.com', Port: 993, Security: 'tls' },
              Sending: { Protocol: 'smtp', Host: 'smtp.example.com', Port: 465, Security: 'tls' },
            }])) as Account;
            imported.push(acc);
          }
        }
        return { imported, skipped } satisfies AccountImportResult;
      }
      case 'ListIdentities':
        return [];
      case 'ListFolders': {
        const accountId = Number(params[0]);
        return this.folders.filter((f) => f.AccountID === accountId);
      }
      case 'ListThreads': {
        const view = (params[0] as MailView) ?? { Unified: 'inbox' };
        let matched = this.messages;
        if (view.FolderID) {
          matched = matched.filter((m) => m.FolderID === view.FolderID);
        } else if (view.Unified === 'starred') {
          matched = matched.filter((m) => (m.Flags ?? []).includes('\\Flagged'));
        } else if (view.Unified === 'inbox') {
          const inboxIds = new Set(this.folders.filter((f) => f.Role === 'inbox').map((f) => f.ID));
          matched = matched.filter((m) => inboxIds.has(m.FolderID));
        } else if (view.LabelID) {
          matched = matched.filter((m) => (this.messageLabels[m.ID] ?? []).some((l) => l.ID === view.LabelID));
        }
        const threadIds = Array.from(new Set(matched.map((m) => m.ThreadID)));
        const items = threadIds
          .map((id) => this.buildThreadSummary(id))
          .filter((x): x is ThreadSummary => x !== null)
          .sort((a, b) => new Date(b.LastDate).getTime() - new Date(a.LastDate).getTime());
        return { Items: items, NextCursor: '' } satisfies ThreadPage;
      }
      case 'GetThread': {
        const threadId = Number(params[0]);
        const msgs = this.messages.filter((m) => m.ThreadID === threadId);
        return {
          ID: threadId,
          Subject: msgs[0]?.Subject ?? '(No Subject)',
          Messages: msgs,
          ReplyTarget: msgs[msgs.length - 1]?.ID ?? 0,
        } satisfies Thread;
      }
      case 'GetMessage':
      case 'GetMessageLazyImages': {
        const id = Number(params[0]);
        const loadRemote = Boolean(params[1]);
        const msg = this.messages.find((m) => m.ID === id);
        if (!msg) throw new Error('message not found');
        return { ...msg, RemoteImagesBlocked: loadRemote ? 0 : msg.RemoteImagesBlocked };
      }
      case 'SetFlags': {
        const [ids, add, remove] = params as [number[], string[], string[]];
        for (const msg of this.messages) {
          if (!ids.includes(msg.ID)) continue;
          const set = new Set(msg.Flags ?? []);
          (add ?? []).forEach((f) => set.add(f));
          (remove ?? []).forEach((f) => set.delete(f));
          msg.Flags = Array.from(set);
        }
        return null;
      }
      case 'ArchiveMessages':
      case 'ArchiveThreads': {
        const ids = (params[0] as number[]) ?? [];
        const isThread = method === 'ArchiveThreads';
        for (const msg of this.messages) {
          const hit = isThread ? ids.includes(msg.ThreadID) : ids.includes(msg.ID);
          if (hit) {
            const folder = this.folders.find((f) => f.ID === msg.FolderID);
            const archive = this.folders.find((f) => f.AccountID === folder?.AccountID && f.Role === 'archive');
            if (archive) msg.FolderID = archive.ID;
          }
        }
        return { Moved: ids.length };
      }
      case 'Delete': {
        const ids = (params[0] as number[]) ?? [];
        for (const msg of this.messages) {
          if (ids.includes(msg.ID)) {
            const folder = this.folders.find((f) => f.ID === msg.FolderID);
            const trash = this.folders.find((f) => f.AccountID === folder?.AccountID && f.Role === 'trash');
            if (trash) msg.FolderID = trash.ID;
          }
        }
        return null;
      }
      case 'Move': {
        const [ids, targetFolderId] = params as [number[], number];
        for (const msg of this.messages) {
          if (ids.includes(msg.ID)) msg.FolderID = targetFolderId;
        }
        return null;
      }
      case 'MarkAllAsRead': {
        for (const msg of this.messages) {
          const set = new Set(msg.Flags ?? []);
          set.add('\\Seen');
          msg.Flags = Array.from(set);
        }
        return this.messages.length;
      }
      case 'TrustImageSender':
        return null;
      case 'SyncNow':
        return null;
      case 'Search':
      case 'SearchWith': {
        let q: SearchQuery = {};
        if (method === 'Search') {
          q = { AccountID: Number(params[0] ?? 0), Text: String(params[1] ?? '') };
        } else {
          q = (params[0] as SearchQuery) ?? {};
        }
        const needle = (q.Text ?? '').trim().toLowerCase();
        return this.messages.filter((m) => {
          if (q.AccountID) {
            const f = this.folders.find((x) => x.ID === m.FolderID);
            if (f?.AccountID !== q.AccountID) return false;
          }
          if (q.Unread === true && (m.Flags ?? []).includes('\\Seen')) return false;
          if (q.Starred === true && !(m.Flags ?? []).includes('\\Flagged')) return false;
          if (q.HasAttachments && !m.HasAttachments) return false;
          if (q.LabelID && !(this.messageLabels[m.ID] ?? []).some((l) => l.ID === q.LabelID)) return false;
          if (q.From && !m.From.toLowerCase().includes(q.From.toLowerCase())) return false;
          if (needle) {
            const hay = `${m.Subject} ${m.From} ${m.Snippet} ${m.Text}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        }) satisfies MessageSummary[];
      }
      case 'ListDrafts': {
        const accId = Number(params[0] ?? 0);
        return accId ? this.drafts.filter((d) => d.AccountID === accId) : this.drafts;
      }
      case 'ListOutbox':
        return this.outbox;
      case 'CancelOutbox': {
        const id = Number(params[0]);
        this.outbox = this.outbox.filter((o) => o.ID !== id);
        return null;
      }
      case 'NewDraft': {
        const [accountId, mode, sourceId] = params as [number, string, number];
        const src = this.messages.find((m) => m.ID === sourceId);
        const draft: Draft = {
          ID: ++this.nextId,
          AccountID: accountId || this.accounts[0]?.ID || 1,
          Mode: mode || 'new',
          SourceMessageID: sourceId || 0,
          To: src && (mode === 'reply' || mode === 'reply_all') ? [src.From] : [],
          Cc: src && mode === 'reply_all' ? (src.Cc ?? []) : [],
          Bcc: [],
          ReplyTo: '',
          Subject: src ? (mode === 'forward' ? `Fwd: ${src.Subject}` : `Re: ${src.Subject}`) : '',
          HTML: src && mode === 'forward' ? `<p></p><blockquote>${src.HTML || src.Text}</blockquote>` : '',
          Attachments: [],
          UpdatedAt: new Date().toISOString(),
          Revision: 1,
        };
        this.drafts.unshift(draft);
        return draft;
      }
      case 'SaveDraft': {
        const incoming = params[0] as Draft;
        const idx = this.drafts.findIndex((d) => d.ID === incoming.ID);
        const updated: Draft = { ...incoming, Revision: (incoming.Revision || 0) + 1, UpdatedAt: new Date().toISOString() };
        if (idx >= 0) this.drafts[idx] = updated;
        else this.drafts.unshift(updated);
        return updated;
      }
      case 'DeleteDraft': {
        const id = Number(params[0]);
        this.drafts = this.drafts.filter((d) => d.ID !== id);
        return null;
      }
      case 'AddAttachment': {
        const [draftId, srcPath] = params as [number, string];
        const draft = this.drafts.find((d) => d.ID === draftId);
        const filename = srcPath.split('/').pop() || 'attachment.bin';
        const att = { ID: ++this.nextId, Filename: filename, ContentType: 'application/octet-stream', Size: 1024 };
        if (draft) {
          draft.Attachments = [...(draft.Attachments ?? []), att];
          draft.Revision += 1;
        }
        return att;
      }
      case 'RemoveAttachment': {
        const [draftId, attId] = params as [number, number];
        const draft = this.drafts.find((d) => d.ID === draftId);
        if (draft) {
          draft.Attachments = (draft.Attachments ?? []).filter((a) => a.ID !== attId);
          draft.Revision += 1;
        }
        return null;
      }
      case 'Send':
      case 'SendRevision':
      case 'SendLater': {
        const draftId = Number(params[0]);
        const draft = this.drafts.find((d) => d.ID === draftId);
        if (draft) {
          this.outbox.unshift({
            ID: ++this.nextId,
            Subject: draft.Subject || '(No Subject)',
            To: draft.To,
            State: method === 'SendLater' ? 'scheduled' : 'queued',
            CreatedAt: new Date().toISOString(),
            DraftID: draft.ID,
            SendAt: method === 'SendLater' ? String(params[2] ?? '') : undefined,
            Attempts: 0,
          });
          this.drafts = this.drafts.filter((d) => d.ID !== draftId);
        }
        return null;
      }
      case 'CompleteContacts': {
        const q = String(params[0] ?? '').toLowerCase();
        const pool: ContactCompletion[] = [
          { Name: 'Sarah Lin', Address: 'sarah@godwit.email', Subtitle: 'Engineering' },
          { Name: 'Mina Park', Address: 'mina@designstudio.co', Subtitle: 'Design' },
          { Name: 'CloudCompute Billing', Address: 'billing@cloudcompute.io', Subtitle: 'Vendor' },
        ];
        return pool.filter((c) => !q || c.Name.toLowerCase().includes(q) || c.Address.toLowerCase().includes(q));
      }
      case 'GetAttachment': {
        const attId = Number(params[0]);
        for (const msg of this.messages) {
          const found = (msg.Attachments ?? []).find((a) => a.ID === attId);
          if (found) return [`/mock/attachments/${found.Filename}`, found];
        }
        return ['/mock/attachments/file.bin', { ID: attId, Filename: 'file.bin', ContentType: 'application/octet-stream', Size: 0, Inline: false }];
      }
      case 'ListLabels':
        return this.labels;
      case 'MessageLabels': {
        const ids = (params[0] as number[]) ?? [];
        const out: Record<number, AppliedLabel[]> = {};
        for (const id of ids) {
          if (this.messageLabels[id]) out[id] = this.messageLabels[id];
        }
        return out;
      }
      case 'CreateLabel': {
        const input = params[0] as LabelInput;
        const lbl: Label = {
          ID: ++this.nextId,
          Slug: input.Name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          Name: input.Name,
          Description: input.Description ?? '',
          Color: input.Color ?? '#3b82f6',
          Icon: input.Icon ?? 'tag',
          Builtin: false,
          Position: this.labels.length,
          Count: 0,
          Unread: 0,
        };
        this.labels.push(lbl);
        return lbl;
      }
      case 'UpdateLabel': {
        const [id, input] = params as [number, LabelInput];
        const lbl = this.labels.find((l) => l.ID === id);
        if (!lbl) throw new Error('label not found');
        lbl.Name = input.Name;
        if (input.Description !== undefined) lbl.Description = input.Description;
        if (input.Color !== undefined) lbl.Color = input.Color;
        return lbl;
      }
      case 'DeleteLabel': {
        const id = Number(params[0]);
        this.labels = this.labels.filter((l) => l.ID !== id);
        return null;
      }
      case 'SetLabel': {
        const [msgIds, labelId, on] = params as [number[], number, boolean];
        const lbl = this.labels.find((l) => l.ID === labelId);
        if (!lbl) return null;
        for (const mid of msgIds) {
          const current = this.messageLabels[mid] ?? [];
          if (on) {
            if (!current.some((x) => x.ID === labelId)) {
              this.messageLabels[mid] = [...current, { ID: lbl.ID, Slug: lbl.Slug, Name: lbl.Name, Color: lbl.Color }];
            }
          } else {
            this.messageLabels[mid] = current.filter((x) => x.ID !== labelId);
          }
        }
        return null;
      }
      case 'SavedViews':
        return this.savedViews;
      case 'SaveView': {
        const v = params[0] as SavedView;
        if (v.ID) {
          const idx = this.savedViews.findIndex((x) => x.ID === v.ID);
          if (idx >= 0) this.savedViews[idx] = { ...v, Revision: v.Revision + 1 };
          return v.ID;
        }
        const id = ++this.nextId;
        this.savedViews.push({ ...v, ID: id, Revision: 1, Unread: 0 });
        return id;
      }
      case 'DeleteView': {
        const id = Number(params[0]);
        this.savedViews = this.savedViews.filter((v) => v.ID !== id);
        return null;
      }
      case 'ViewContents': {
        const allThreads = Array.from(new Set(this.messages.map((m) => m.ThreadID)))
          .map((id) => this.buildThreadSummary(id))
          .filter((x): x is ThreadSummary => x !== null);
        return {
          Groups: [
            {
              ID: 'all',
              Name: 'Matching',
              Items: allThreads,
              Total: allThreads.length,
              NextCursor: '',
            },
          ],
        } satisfies ViewContents;
      }
      case 'Rules':
        return this.rules;
      case 'SaveRule': {
        const r = params[0] as Rule;
        if (r.ID) {
          const idx = this.rules.findIndex((x) => x.ID === r.ID);
          if (idx >= 0) this.rules[idx] = r;
          return r.ID;
        }
        const id = ++this.nextId;
        this.rules.push({ ...r, ID: id });
        return id;
      }
      case 'DeleteRule': {
        const id = Number(params[0]);
        this.rules = this.rules.filter((r) => r.ID !== id);
        return null;
      }
      case 'SetRuleEnabled': {
        const [id, on] = params as [number, boolean];
        const r = this.rules.find((x) => x.ID === id);
        if (r) r.Enabled = on;
        return null;
      }
      case 'RunRuleOnExisting':
        return 1;
      case 'ListSignatures':
        return this.signatures;
      case 'CreateSignature': {
        const name = String(params[0] ?? 'Signature');
        const sig: Signature = { ID: ++this.nextId, Name: name, HTML: '', Accounts: [] };
        this.signatures.push(sig);
        return sig;
      }
      case 'UpdateSignature': {
        const [id, patch] = params as [number, SignaturePatch];
        const sig = this.signatures.find((s) => s.ID === id);
        if (!sig) throw new Error('signature not found');
        if (patch.Name !== undefined) sig.Name = patch.Name;
        if (patch.HTML !== undefined) sig.HTML = patch.HTML;
        return sig;
      }
      case 'DeleteSignature': {
        const id = Number(params[0]);
        this.signatures = this.signatures.filter((s) => s.ID !== id);
        return null;
      }
      case 'ListModelServices':
        return this.modelServices;
      case 'AddModelService': {
        const input = params[0] as ModelServiceInput;
        const ms: ModelService = {
          ID: ++this.nextId,
          Name: input.Name,
          Kind: input.Kind || 'openai',
          BaseURL: input.BaseURL,
          Provider: input.Provider || 'other',
          Slug: input.Name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          Models: input.Models?.length ? input.Models : ['gpt-4.1-mini'],
          JudgeFormat: input.JudgeFormat || '',
          JudgeModel: input.JudgeModel || '',
          HasKey: Boolean(input.APIKey),
          Version: 1,
        };
        this.modelServices.push(ms);
        return ms;
      }
      case 'UpdateModelService': {
        const [id, input] = params as [number, ModelServiceInput];
        const ms = this.modelServices.find((m) => m.ID === id);
        if (!ms) throw new Error('service not found');
        ms.Name = input.Name;
        ms.Kind = input.Kind;
        ms.BaseURL = input.BaseURL;
        ms.Models = input.Models;
        ms.JudgeFormat = input.JudgeFormat || '';
        ms.JudgeModel = input.JudgeModel || '';
        if (input.APIKey) ms.HasKey = true;
        ms.Version += 1;
        return ms;
      }
      case 'RemoveModelService': {
        const id = Number(params[0]);
        this.modelServices = this.modelServices.filter((m) => m.ID !== id);
        return null;
      }
      case 'CheckModelService': {
        const input = params[1] as ModelServiceInput;
        return {
          BaseURL: input.BaseURL,
          Endpoint: `${input.BaseURL.replace(/\/$/, '')}/chat/completions`,
          Models: input.Models?.length ? input.Models : ['gpt-4.1', 'gpt-4.1-mini'],
          ListSupported: true,
        } satisfies ServiceCheck;
      }
      case 'ListTranslators':
        return [{ ID: '', Name: 'Default AI Model', Kind: 'model' }] satisfies TranslatorInfo[];
      case 'ListSkills':
        return this.skills;
      case 'ListConversations':
        return this.conversations;
      case 'NewConversation': {
        const conv: Conversation = {
          ID: ++this.nextId,
          Kind: String(params[0] ?? 'ask'),
          Title: 'New Conversation',
          Model: this.settings.DefaultModel,
          UpdatedAt: new Date().toISOString(),
          Turns: [],
        };
        this.conversations.unshift(conv);
        return conv;
      }
      case 'GetConversation': {
        const id = Number(params[0]);
        const conv = this.conversations.find((c) => c.ID === id);
        if (!conv) throw new Error('conversation not found');
        return conv;
      }
      case 'DeleteConversation': {
        const id = Number(params[0]);
        this.conversations = this.conversations.filter((c) => c.ID !== id);
        return null;
      }
      case 'CancelRun':
        return null;
      case 'ResolveApproval':
        return null;
      case 'GetSettings':
        return { ...this.settings };
      case 'SetSettings': {
        this.settings = { ...this.settings, ...(params[0] as Settings) };
        return { ...this.settings };
      }
      case 'ImageCacheSize':
        return 4_820_992;
      case 'ClearImageCache':
        return null;
      case 'SetUIForeground':
      case 'SetUIReady':
      case 'SetTimeZone':
        return null;
      default:
        return null;
    }
  }

  stream(
    method: string,
    params: unknown[],
    onMessage: (data: unknown) => void,
    onEnd: () => void,
  ): () => void {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    if (method === 'Subscribe') {
      return () => {
        cancelled = true;
      };
    }

    if (method === 'RunSkill') {
      const [skillName, target] = params as [string, SkillTarget];
      const msg = this.messages.find((m) => m.ID === target?.ID);
      if (skillName === 'translate' && target?.PreserveHTML) {
        timers.push(
          setTimeout(() => {
            if (cancelled) return;
            onMessage({
              Kind: 'text',
              Subject: msg?.Subject ? `[译] ${msg.Subject}` : '',
              Text: '你好 Alex，Android APK 和 iOS 模拟器构建进展顺利。明天上午 10:00 我们一起评审同步基准测试结果？',
              Translations: {
                'Godwit Mobile v1.0 Launch': 'Godwit 移动端 v1.0 发布',
                'Embedded Go Engine + Capacitor Native Shells': '内嵌 Go 引擎 + Capacitor 原生壳',
                'Hi Alex,': '你好 Alex，',
                'The Android APK and iOS Simulator builds are looking great. Key milestones completed:':
                  'Android APK 和 iOS 模拟器构建进展非常顺利，关键里程碑已完成：',
                'Offline SQLite + FTS5': '离线 SQLite + FTS5',
                'local search under 15ms': '本地搜索低于 15 毫秒',
                'Keychain / Keystore': '系统钥匙串 / Keystore',
                'credential isolation': '凭证安全隔离',
                'Wit AI': 'Wit AI',
                'streaming assistant & privacy masking': '流式助手与隐私脱敏',
                'Can we review the offline sync benchmarks tomorrow at 10:00 AM?':
                  '明天上午 10:00 我们一起评审离线同步基准测试结果？',
                'Best,': '祝好，',
              },
            } satisfies AIEvent);
            onMessage({ Kind: 'done' } satisfies AIEvent);
            onEnd();
          }, 120),
        );
      } else {
        const chunks =
          skillName === 'translate'
            ? [
                `[译文] ${msg?.Subject ?? ''}\n\n`,
                '你好 Alex，Android APK 和 iOS 模拟器构建进展顺利。',
                '已完成离线 SQLite FTS5 搜索、系统密钥链隔离和 Wit AI 隐私脱敏。',
                '明天上午 10:00 我们一起评审同步基准测试结果？',
              ]
            : [
                '• **核心进展**：Android APK 与 iOS 模拟器版本已完成集成。\n',
                '• **关键能力**：离线 SQLite+FTS5 搜索、原生 Keychain/Keystore 凭证隔离、Wit AI 脱敏。\n',
                '• **待办事项**：明天 10:00 评审离线同步基准测试数据。',
              ];
        chunks.forEach((chunk, i) => {
          timers.push(
            setTimeout(() => {
              if (cancelled) return;
              onMessage({ Kind: 'text', Text: chunk } satisfies AIEvent);
              if (i === chunks.length - 1) {
                onMessage({ Kind: 'done' } satisfies AIEvent);
                onEnd();
              }
            }, 120 * (i + 1)),
          );
        });
      }
    } else if (method === 'Ask' || method === 'AskWith') {
      const [convId, prompt] = params as [number, string];
      const turnId = `turn-${Date.now()}`;
      const wantsDraft = /draft|起草|回复|reply/i.test(prompt);
      const conv = this.conversations.find((c) => c.ID === convId);
      const replyText = wantsDraft
        ? `我已为你准备好回复草稿方案（针对「${prompt}」）。请点击下方卡片批准创建草稿：`
        : `根据你的本地邮箱索引，针对「${prompt}」的分析如下：\n\n• 共有 **3 封未读邮件** 值得关注（含 Sarah 的移动端发布清单与 12 月账单）。\n• 所有敏感凭证已在发送至模型前完成本地脱敏。`;
      const parts = replyText.match(/.{1,24}/g) ?? [replyText];
      parts.forEach((part, idx) => {
        timers.push(
          setTimeout(() => {
            if (cancelled) return;
            onMessage({
              Kind: 'text',
              Text: part,
              ConversationID: convId,
              RunID: 99,
              Turn: turnId,
              Ends: false,
            } satisfies WitEvent);
            if (idx === parts.length - 1) {
              const approvals = wantsDraft
                ? [
                    {
                      ID: ++this.nextId,
                      RunID: 99,
                      ConversationID: convId,
                      Seq: 1,
                      CallID: 'call-draft-1',
                      Tool: 'create_draft',
                      Summary: 'Create reply draft to sarah@godwit.email',
                      State: 'pending',
                      DraftID: this.drafts[0]?.ID ?? 3001,
                    },
                  ]
                : undefined;
              if (conv) {
                conv.Turns = [
                  ...(conv.Turns ?? []),
                  {
                    ID: turnId,
                    Question: prompt,
                    Text: replyText,
                    Approvals: approvals,
                    Asked: new Date().toISOString(),
                    Answered: new Date().toISOString(),
                  },
                ];
              }
              onMessage({
                Kind: wantsDraft ? 'interrupted' : 'done',
                ConversationID: convId,
                RunID: 99,
                Turn: turnId,
                Ends: true,
                Approvals: approvals,
              } satisfies WitEvent);
              onEnd();
            }
          }, 80 * (idx + 1)),
        );
      });
    } else {
      timers.push(setTimeout(() => { if (!cancelled) onEnd(); }, 50));
    }

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }

  uploadFile(file: File): UploadResult {
    return {
      path: `/mock/uploads/${Date.now()}/${file.name}`,
      filename: file.name,
      size: file.size,
      contentType: file.type || 'application/octet-stream',
    };
  }
}

export const mockBackend = new MockBackend();
