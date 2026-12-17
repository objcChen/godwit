// Exact TypeScript types mirroring Godwit Go core.Service JSON wire types
// (PascalCase for untagged Go structs, camelCase/snake_case where tagged).

export interface ServerConfig {
  Protocol: string;
  Host: string;
  Port: number;
  Security: string; // "tls" | "starttls" | "none"
  Path?: string;
  Auth?: string; // "password" | "api_token" | "oauth"
}

export interface SyncRange {
  Mode?: string;
  Days?: number;
  Limit?: number;
}

export interface Account {
  ID: number;
  Email: string;
  Name: string;
  Alias: string;
  Signature: string;
  Username: string;
  SendUsername?: string;
  SignatureID: number;
  Icon?: string;
  AIInstructions?: string;
  IsDefault: boolean;
  LabelKeywords?: boolean;
  Sync?: SyncRange;
  IMAPPollMinutes?: number;
  Folders?: number;
  AuthType: string;
  Status: string; // "ok" | "reauth_required" | "error"
  SendRefused?: boolean;
  Receiving: ServerConfig;
  Sending: ServerConfig;
  Provider: string;
  StatusDetail?: string;
  OAuthClientID?: string;
  Kind?: string; // "" | "local_archive"
  ReceiveOnly?: boolean;
  Position: number;
}

export interface AccountInput {
  Email: string;
  Name?: string;
  Alias?: string;
  Signature?: string;
  Username?: string;
  Password?: string;
  SendUsername?: string;
  SendPassword?: string;
  IsDefault?: boolean;
  Receiving: ServerConfig;
  Sending: ServerConfig;
  Provider?: string;
  OAuthFlowID?: string;
  ReceiveOnly?: boolean;
  ConfirmedHosts?: string[];
}

export interface AccountPatch {
  Name?: string;
  Alias?: string;
  Signature?: string;
  SignatureID?: number;
  IsDefault?: boolean;
  IMAPPollMinutes?: number;
  AIInstructions?: string;
  LabelKeywords?: boolean;
}

export interface CheckStep {
  Name: string;
  OK: boolean;
  Skipped?: boolean;
  Kind?: string;
  Detail?: string;
}

export interface CheckReport {
  Steps: CheckStep[];
  Folders?: number;
  Host?: string;
  URL?: string;
  Confirm?: string;
}

export interface ProviderEntry {
  Protocol: string;
  Host: string;
  Port: number;
  Security: string;
  Path?: string;
}

export interface AuthProvider {
  ID: string;
  Name: string;
  Domains?: string[];
  Entries?: ProviderEntry[];
  HelpURL?: string;
  Username?: string;
  OAuth?: {
    ClientID?: string;
    Scopes?: string[];
  } | null;
}

export interface OAuthClient {
  ID?: string;
  Secret?: string;
  Account?: number;
  AddressBook?: number;
}

export interface AccountImportEntry {
  email: string;
  name?: string;
  provider?: string;
  exists?: boolean;
}

export interface AccountImportPreview {
  accounts: AccountImportEntry[];
  digest?: string;
}

export interface AccountImportSkip {
  email: string;
  reason: string;
}

export interface AccountImportResult {
  imported: Account[];
  skipped: AccountImportSkip[];
}

export interface Identity {
  ID: number;
  AccountID: number;
  Name: string;
  Email: string;
  ReplyTo: string;
  SignatureID: number;
  IsDefault: boolean;
  Mailbox?: string;
}

export interface Folder {
  ID: number;
  AccountID: number;
  Name: string;
  Role: string; // "inbox" | "sent" | "trash" | "drafts" | "junk" | "archive" | ""
  Delim?: string;
  Unread: number;
  Total: number;
  MailboxUnread?: number;
}

export interface MailView {
  FolderID?: number;
  Unified?: string; // "inbox" | "starred"
  LabelID?: number;
  AccountID?: number;
}

export interface SecurityReport {
  Status?: string; // "verified" | "warning" | "danger" | "none" | ""
  Summary?: string;
  Reasons?: string[];
  SPF?: string;
  DKIM?: string;
  DMARC?: string;
}

export interface ThreadSummary {
  ID: number;
  AccountID: number;
  Subject: string;
  Snippet: string;
  From: string;
  Participants?: string[];
  Count: number;
  Unread: number;
  Flagged: number;
  LastDate: string;
  HasAttachments: boolean;
  Security?: SecurityReport;
  UnsubscribeMessageID?: number;
}

export interface ThreadPage {
  Items: ThreadSummary[];
  NextCursor: string;
}

export interface AttachmentInfo {
  ID: number;
  Filename: string;
  ContentType: string;
  Size: number;
  Inline: boolean;
}

export interface MessageSummary {
  ID: number;
  ThreadID: number;
  FolderID: number;
  FolderIDs?: number[];
  Subject: string;
  From: string;
  FromName?: string;
  Snippet: string;
  To?: string[];
  Cc?: string[];
  Date: string;
  Flags?: string[];
  HasAttachments: boolean;
  AuthResults?: string;
  Security?: SecurityReport;
  ListMail?: boolean;
  HasUnsubscribe?: boolean;
}

export interface Message extends MessageSummary {
  ReplyTo?: string;
  HTML: string;
  Text: string;
  Truncated?: boolean;
  RemoteImagesBlocked: number;
  TrackersBlocked: number;
  InJunk: boolean;
  Attachments?: AttachmentInfo[];
}

export interface Thread {
  ID: number;
  Subject: string;
  Messages: MessageSummary[];
  ReplyTarget: number;
  Drafts?: Draft[];
}

export interface DraftAttachment {
  ID: number;
  Filename: string;
  ContentType: string;
  Size: number;
  ContentID?: string;
}

export interface Draft {
  ID: number;
  AccountID: number;
  Mode: string; // "new" | "reply" | "reply_all" | "forward"
  SourceMessageID: number;
  To: string[];
  Cc: string[];
  Bcc: string[];
  ReplyTo: string;
  Subject: string;
  HTML: string;
  Attachments?: DraftAttachment[];
  UpdatedAt: string;
  Revision: number;
  FromProgram?: boolean;
  ScheduledFor?: string;
  IdentityID?: number;
  From?: string;
}

export interface OutboxItem {
  ID: number;
  Subject: string;
  To?: string[];
  State: string;
  LastError?: string;
  CreatedAt: string;
  DraftID: number;
  SendAfter?: string;
  SendAt?: string;
  Attempts: number;
}

export interface ContactCompletion {
  Name: string;
  Subtitle?: string;
  Address: string;
}

export interface SearchQuery {
  AccountID?: number;
  Text?: string;
  From?: string;
  FromAddr?: string;
  Since?: string;
  Until?: string;
  HasAttachments?: boolean;
  LabelID?: number;
  Unread?: boolean;
  Starred?: boolean;
}

export interface Label {
  ID: number;
  Slug: string;
  Name: string;
  Description: string;
  Color: string;
  Icon: string;
  Builtin: boolean;
  Position: number;
  Count: number;
  Unread: number;
}

export interface LabelInput {
  Name: string;
  Description?: string;
  Color?: string;
  Icon?: string;
}

export interface AppliedLabel {
  ID: number;
  Slug: string;
  Name: string;
  Color: string;
  Icon?: string;
}

export interface RuleCondition {
  field: string;
  op: string;
  value: string;
  match?: string;
  group?: RuleCondition[];
}

export interface RuleAction {
  kind: string;
  label?: string;
  to?: string;
  dir?: string;
  subfolder?: boolean;
  naming?: string;
}

export interface RuleDoc {
  version: number;
  name: string;
  trigger: string; // "incoming" | "manual"
  trigger_arg?: string;
  account?: number;
  match: string; // "all" | "any"
  conditions: RuleCondition[];
  actions: RuleAction[];
}

export interface Rule {
  ID: number;
  Enabled: boolean;
  Background: boolean;
  Doc: RuleDoc;
  Confirmed?: string[];
}

export interface ViewGroup {
  id: string;
  name: string;
  match: string;
  conditions: RuleCondition[];
}

export interface SavedViewDoc {
  version: number;
  account?: number;
  match: string; // "all" | "any"
  conditions: RuleCondition[];
  groups: ViewGroup[];
}

export interface SavedView {
  ID: number;
  Name: string;
  Icon: string;
  Doc: SavedViewDoc;
  Revision: number;
  Unread: number;
}

export interface ViewRow extends ThreadSummary {
  Status?: string;
  NewReply?: boolean;
  WaitingDays?: number;
  Manual?: boolean;
}

export interface ViewGroupPage {
  ID: string;
  Name: string;
  Total: number;
  Items: ViewRow[];
  NextCursor?: string;
}

export interface ViewContents {
  Groups: ViewGroupPage[];
}

export interface Signature {
  ID: number;
  Name: string;
  HTML: string;
  Accounts?: number[];
}

export interface SignaturePatch {
  Name?: string;
  HTML?: string;
}

export interface CapStatus {
  OK: boolean;
  Error?: string;
  CheckedAt?: string;
}

export interface ModelService {
  ID: number;
  Name: string;
  Kind: string; // "openai" | "responses" | "anthropic" | ""
  BaseURL: string;
  Provider: string;
  Slug: string;
  Models: string[];
  Names?: Record<string, string>;
  JudgeFormat: string; // "decisions" | "system_one" | ""
  JudgeModel: string;
  Email?: string;
  HasKey: boolean;
  Version: number;
  ManagedBy?: string;
  Status?: Record<string, CapStatus>;
}

export interface ModelServiceInput {
  Name: string;
  Kind: string;
  BaseURL: string;
  APIKey?: string;
  KeyAction?: string;
  OAuthFlowID?: string;
  Models: string[];
  Provider?: string;
  JudgeFormat?: string;
  JudgeModel?: string;
}

export interface ServiceCheck {
  BaseURL: string;
  Endpoint: string;
  Models: string[];
  Names?: Record<string, string>;
  ListSupported: boolean;
  NoListStatus?: number;
  JudgeEndpoint?: string;
  JudgeModels?: string[];
  JudgeListed?: boolean;
}

export interface TranslatorInfo {
  ID: string;
  Name: string;
  Kind?: string;
}

export interface MaskCategory {
  Enabled?: boolean;
  Action?: string; // "mask" | "warn" | "off"
}

export interface MaskCategories {
  Secrets?: MaskCategory;
  IDs?: MaskCategory;
  Codes?: MaskCategory;
  Phones?: MaskCategory;
  Emails?: MaskCategory;
  Names?: MaskCategory;
  Addresses?: MaskCategory;
  Accounts?: MaskCategory;
}

export interface Settings {
  Theme: string; // "system" | "light" | "dark"
  Density?: string;
  FontSize?: number;
  BodyFontSize?: number;
  UILanguage: string; // "zh-Hans" | "en" | ""
  ReadingLanguage: string;
  ReplyLanguage?: string;
  NoTranslate?: string[];
  BackgroundReceive?: string;
  BackgroundSync?: string;
  NotifyNewMail: boolean;
  NotifyPreview: boolean;
  NotifyNewMailDisabledAccounts?: Record<number, boolean>;
  QuickReplies?: boolean;
  ThreadView: boolean;
  SummaryMode?: string;
  DefaultModel: string;
  SmallModel: string;
  Translator: string;
  JudgeService: string;
  JudgeThreshold?: number;
  SignatureDelimiter?: boolean;
  AutoLabel?: boolean;
  Masking: boolean;
  MaskCategories?: MaskCategories;
  MaskWords?: string[];
  MaskWordsCase?: boolean;
  MaskWordsWhole?: boolean;
  MaskAllow?: string[];
  SecurityWarnings: boolean;
  VerifiedBadge: boolean;
  SecurityAI?: boolean;
  RuleAI?: boolean;
  CollapseQuotes?: boolean;
  ImageRetentionDays: number;
  RemoteImages: string; // "auto" | "trusted" | "ask"
  ProxyMode: string; // "system" | "custom" | "off"
  ProxyURL?: string;
  ProxyBypass?: string[];
  ProxyUser?: string;
  ProxyPassword?: string;
  ProxyPasswordSet?: boolean;
  SettingsVersion?: number;
}

export interface SkillInfo {
  Name: string;
  DisplayName?: string;
  Description: string;
  Icon?: string;
  On?: string[];
  Output?: string;
  Model?: string;
  Tier?: string;
  Builtin: boolean;
  Enabled: boolean;
  UI?: boolean;
  Error?: string;
}

export interface SkillTarget {
  Kind: 'message' | 'thread' | 'selection' | 'draft';
  ID: number;
  Text?: string;
  PreserveHTML?: boolean;
}

export interface AIToolCall {
  ID: string;
  Name: string;
  Args?: unknown;
}

export interface AIToolResult {
  CallID: string;
  Output?: string;
  Error?: string;
}

export interface AIError {
  Code?: string;
  Msg?: string;
  Detail?: string;
}

export interface AIEvent {
  Kind: string; // "text" | "reasoning" | "tool_call" | "tool_result" | "interrupted" | "done" | "error"
  Text?: string;
  Call?: AIToolCall;
  Result?: AIToolResult;
  Interrupts?: AIToolCall[];
  Err?: AIError;
  Model?: string;
  Translations?: Record<string, string>;
  Subject?: string;
}

export interface Approval {
  ID: number;
  RunID: number;
  ConversationID: number;
  Seq: number;
  CallID: string;
  Tool: string;
  Args?: unknown;
  Summary: string;
  State: string; // "pending" | "executing" | "done" | "failed" | "rejected" | "stale"
  Error?: string;
  Destinations?: string[];
  SessionAllow?: boolean;
  DraftID: number;
  DraftEdit?: boolean;
}

export interface Citation {
  N: number;
  MessageID: number;
  Subject: string;
  From: string;
  Date?: string;
  Snippet?: string;
}

export interface TurnCall {
  CallID: string;
  Name: string;
  Args?: unknown;
  Output?: string;
  Error?: string;
  Approval?: Approval;
}

export interface Turn {
  ID: string;
  Question: string;
  Quoted?: Citation[];
  Text: string;
  Reasoning?: string;
  Calls?: TurnCall[];
  Approvals?: Approval[];
  Asked?: string;
  Answered?: string;
  Failed?: string;
}

export interface Conversation {
  ID: number;
  Kind: string; // "ask" | "assist"
  Title: string;
  Model?: string;
  Effort?: string;
  DraftID?: number;
  Turns?: Turn[];
  ActiveRunID?: number;
  UpdatedAt: string;
  Answering?: boolean;
  Awaiting?: boolean;
}

export interface WitEvent extends AIEvent {
  ConversationID: number;
  RunID: number;
  Turn: string;
  Ends: boolean;
  Citations?: Citation[];
  Approvals?: Approval[];
}

export interface GodwitEvent {
  Type: string;
  AccountID?: number;
  FolderID?: number;
  ThreadIDs?: number[];
  MessageIDs?: number[];
  Error?: string;
  Kind?: string;
  ConversationID?: number;
  DraftID?: number;
}

export interface UploadResult {
  path: string;
  filename: string;
  size: number;
  contentType: string;
}
