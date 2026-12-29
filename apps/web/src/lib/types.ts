// Shapes returned by the API (see apps/api). Only the fields the web app reads are typed.

export type ActType =
  | "CONSTITUTIE"
  | "COD"
  | "LEGE"
  | "LEGE_CONSTITUTIONALA"
  | "ORDONANTA_URGENTA"
  | "ORDONANTA"
  | "HOTARARE_GUVERN"
  | "HOTARARE"
  | "DECRET"
  | "DECRET_LEGE"
  | "ORDIN"
  | "DECIZIE"
  | "DECIZIE_CCR"
  | "REGULAMENT"
  | "NORMA"
  | "INSTRUCTIUNI"
  | "METODOLOGIE"
  | "RECTIFICARE"
  | "ANEXA"
  | "COMUNICAT"
  | "OTHER";

export type ValidationStatus =
  | "PENDING"
  | "VERIFIED"
  | "REQUIRES_REVIEW"
  | "CONFLICTING_SOURCES"
  | "POTENTIALLY_OUTDATED"
  | "FAILED_VALIDATION";

export type VersionKind = "ORIGINAL" | "CONSOLIDATED" | "SOURCE_CURRENT_TEXT" | "REPUBLICATION" | "CORRECTION" | "MANUAL_CORRECTION";

export interface ActSummary {
  id: string;
  slug: string;
  actType: ActType;
  rawActType: string | null;
  actNumber: string | null;
  actYear: number | null;
  actDate: string | null;
  title: string;
  issuingAuthority: string | null;
  publicationDate: string | null;
  entryIntoForceDate: string | null;
  entryIntoForceDateSource: string | null;
  status: string;
  validationStatus: ValidationStatus;
  requiresWarning: boolean;
  isIndexable: boolean;
  sourceUrl: string | null;
  lastFetchedAt: string | null;
  lastVerifiedAt: string | null;
}

export interface Publication {
  name: string;
  part: string | null;
  number: string | null;
  date: string | null;
}

export interface Issue {
  ruleCode: string;
  severity: "ERROR" | "WARNING" | "INFO";
  message: string;
}

export interface ActDetail extends ActSummary {
  publication: Publication | null;
  currentVersion: {
    sequence: number;
    kind: VersionKind;
    contentHash: string;
    validationStatus: ValidationStatus;
    fetchedAt: string;
    derivation: { parserVersion: number; checkedParserVersion: number; createdAt: string } | null;
    tableOfContents: Array<{ articleKey: string; heading: string }>;
  } | null;
  versionCount: number;
  issues: Issue[];
  /** Set when the source holds only the header and names the record that carries the text. */
  textRecord: {
    reference: string;
    act: { slug: string; title: string; validationStatus: ValidationStatus; sourceUrl: string } | null;
  } | null;
}

export interface Paragraph {
  text: string;
  label?: string | null;
}

export type DocumentBlock =
  | { kind: "article"; articleKey: string; heading: string; text: string; paragraphs: Paragraph[] | null }
  | { kind: "preamble" | "division" | "annex" | "other" | "article"; text: string; articleKey?: undefined };

export interface DocumentVersion {
  sequence: number;
  kind: VersionKind;
  title: string;
  isCurrent: boolean;
  validationStatus: ValidationStatus;
  fetchedAt: string;
  supersededAt: string | null;
  validFrom: string | null;
  sourceEffectiveDate: string | null;
  correctionReason: string | null;
  derivation: { parserVersion: number; checkedParserVersion: number } | null;
}

export interface DocumentResponse {
  act: ActSummary;
  version: DocumentVersion;
  toc: unknown[];
  blocks: DocumentBlock[];
  unplacedArticles: string[];
}

export interface VersionListItem {
  sequence: number;
  kind: VersionKind;
  contentHash: string;
  validationStatus: ValidationStatus;
  fetchedAt: string;
  supersededAt: string | null;
  validFrom: string | null;
  validTo: string | null;
  title: string;
}

export interface VersionsResponse {
  actId: string;
  currentVersionId: string | null;
  items: VersionListItem[];
}

export interface ArticleResponse {
  act: ActSummary;
  articleKey: string;
  heading: string;
  content: string;
  paragraphs: Paragraph[] | null;
  contentHash: string;
  version: { sequence: number; kind: VersionKind };
}

export type CompareChunk =
  | { type: "same"; text: string }
  | { type: "skip"; blocks: number }
  | { type: "added"; text: string }
  | { type: "removed"; text: string }
  | { type: "changed"; parts: Array<{ type: "same" | "added" | "removed"; text: string }> };

export interface CompareSide {
  sequence: number;
  kind: VersionKind;
  fetchedAt: string;
  validFrom: string | null;
}

export interface CompareResponse {
  act: ActSummary;
  from: CompareSide;
  to: CompareSide;
  identical: boolean;
  stats: { added: number; removed: number; changed: number };
  chunks: CompareChunk[];
}

export interface ListResponse {
  page: number;
  pageSize: number;
  total: number;
  items: ActSummary[];
}

export interface ArticleHit {
  id: string;
  actId: string;
  actSlug: string;
  actTitle: string;
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  articleKey: string;
  heading: string;
  snippet: string;
  validationStatus: ValidationStatus;
  versionKind: VersionKind;
  versionSequence: number;
}

export interface ActHit {
  id: string;
  slug: string;
  title: string;
  titleHighlighted: string;
  actType: ActType;
  rawActType: string | null;
  actNumber: string | null;
  actYear: number | null;
  issuingAuthority: string | null;
  publicationDate: string | null;
  validationStatus: ValidationStatus;
  versionKind: VersionKind | null;
  articleCount: number | null;
}

export interface SearchResponse<H> {
  scope: "acts" | "articles";
  query: string;
  page: number;
  pageSize: number;
  total: number;
  tookMs: number;
  hits: H[];
}

export interface ChangeItem {
  sequence: number;
  kind: VersionKind;
  validationStatus: ValidationStatus;
  storedAt: string;
  validFrom: string | null;
  isCurrent: boolean;
  act: {
    id: string;
    slug: string;
    title: string;
    actType: ActType;
    actNumber: string | null;
    actYear: number | null;
    validationStatus: ValidationStatus;
  };
}

export interface StatsResponse {
  acts: number;
  byType: Array<{ actType: ActType; count: number }>;
  byValidationStatus: Partial<Record<ValidationStatus, number>>;
  lastFetchedAt: string | null;
  lastVerifiedAt: string | null;
  sources: Array<{ code: string; name: string; baseUrl: string; availability: string; availabilityCheckedAt: string | null }>;
}

// Account and assistant (contract agreed with the API; endpoints may not exist yet).

export interface User {
  id: string;
  email: string;
  name: string | null;
  role: string;
  emailNotifications: boolean;
}

export interface ActRef {
  id?: string;
  slug: string;
  title: string;
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  validationStatus: ValidationStatus;
}

export interface Bookmark {
  id: string;
  act: ActRef;
  articleKey: string | null;
  note: string | null;
  createdAt: string;
}

export interface Alert {
  id: string;
  act: ActRef;
  active: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  kind: string;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface PlanLimits {
  assistantQuestionsPerDay: number;
  bookmarks: number;
  alerts: number;
}

export interface Plan {
  code: string;
  name: string;
  priceMonthlyRon: number | null;
  features: string[];
  limits: PlanLimits;
}

export interface MyPlan {
  planCode: string;
  planName: string;
  limits: PlanLimits;
  usage: { assistantQuestionsToday: number; bookmarks: number; alerts: number };
  billingEnabled: boolean;
}

export interface Citation {
  n: number;
  sourceId: string;
  articleVersionId: string;
  actId: string;
  actSlug: string;
  actTitle: string;
  articleKey: string;
  heading: string;
  quote: string;
  validationStatus: ValidationStatus;
}

export type AnswerStatus = "answered" | "insufficient_sources" | "out_of_scope" | "withheld";

export interface AssistantAnswer {
  id: string;
  status: AnswerStatus;
  answer: string;
  citations: Citation[];
  disclaimer: string;
  quota: { limit: number; used: number; remaining: number };
}

export interface AssistantHistoryItem {
  id: string;
  question: string | null;
  status: AnswerStatus | "pending";
  answer: string | null;
  citations: Citation[];
  createdAt: string;
}

export interface RelatedActRef {
  id: string;
  slug: string;
  title: string;
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  validationStatus: ValidationStatus;
}

export interface RelatedResponse {
  outgoing: Array<{ id: string; kind: string; referenceText: string; detectedBy: string; confidence: number; toAct: RelatedActRef | null; candidates: RelatedActRef[] }>;
  incoming: Array<{ id: string; kind: string; referenceText: string; detectedBy: string; confidence: number; fromAct: RelatedActRef }>;
  sameAct: Array<RelatedActRef & { reasons: string[] }>;
}

// ---------------------------------------------------------------------------
// Fiscal watch feed (/v1/watch/<scope>)

export type WatchKey = "codul-fiscal" | "normele-codului-fiscal" | "codul-de-procedura-fiscala";

export type WatchRelationKind = "AMENDS" | "REPEALS" | "IMPLEMENTS" | "INTERPRETS" | "CORRECTS" | "REPUBLISHES" | "MENTIONS";

export interface WatchedActRecord {
  id: string;
  slug: string;
  title: string;
  actType: ActType;
  validationStatus: ValidationStatus;
  lastVerifiedAt: string | null;
  currentVersion: { kind: VersionKind; sequence: number } | null;
}

export interface WatchedAct {
  key: WatchKey;
  commonName: string;
  citation: string;
  records: WatchedActRecord[];
}

export interface WatchUpdate {
  watchKey: WatchKey;
  kind: WatchRelationKind;
  confidence: number;
  foundIn: "title" | "text";
  evidence: string;
  detectedAt: string;
  act: {
    id: string;
    slug: string;
    title: string;
    actType: ActType;
    actNumber: string | null;
    actYear: number | null;
    validationStatus: ValidationStatus;
    entryIntoForceDate: string | null;
    publication: { name: string; number: string | null; date: string | null; part: string | null } | null;
  };
}

export interface WatchNotice {
  id: string;
  issue: { number: string; date: string | null; part: string | null };
  issuer: string | null;
  title: string;
  actNumber: string | null;
  actDate: string | null;
  watchKeys: WatchKey[];
  kind: WatchRelationKind;
  firstSeenAt: string;
  issueUrl: string | null;
  act: { slug: string; title: string } | null;
}

export interface WatchFeed {
  scope: string;
  acts: WatchedAct[];
  updates: WatchUpdate[];
  notices: WatchNotice[];
  status: {
    lastWatchRunAt: string | null;
    monitorulOficial: { availability: string; checkedAt: string | null } | null;
  };
}

export interface AmendmentActBrief {
  id: string;
  slug: string;
  title: string;
  sourceUrl: string | null;
  validationStatus: ValidationStatus;
  publication: { number: string; date: string; part: string | null } | null;
}

export interface AmendmentChange {
  point: string | null;
  op: "MODIFY" | "INSERT" | "REPEAL";
  label: string;
  instruction: string;
  newText: string | null;
  oldText: string | null;
  oldFrom: { kind: "original" | "amendment"; act: AmendmentActBrief } | null;
  oldNote: string | null;
  diff: Array<{ type: "same" | "added" | "removed"; text: string }> | null;
}

export interface AmendmentTarget {
  watchKey: WatchKey;
  commonName: string;
  citation: string;
  textRecord: AmendmentActBrief | null;
  heading: string;
  header: string;
  changes: AmendmentChange[];
}

export interface AmendmentsResponse {
  act: AmendmentActBrief;
  targets: AmendmentTarget[];
}

// ---------------------------------------------------------------------------
// Fiscal codes, consolidated (unofficial) forms from legislatie.just.ro

export interface CodeSummary {
  key: string;
  commonName: string;
  citation: string;
  title?: string;
  subtitle?: string;
  /** Consolidation date; null when not read yet. */
  asOf: string | null;
  articleCount?: number;
  changeCount?: number;
  pendingOldTexts?: number;
  sourceUrl?: string;
  lastCheckedAt?: string;
}

export interface CodeArticleBrief {
  key: string;
  kind: "ARTICLE" | "ANNEX" | "POINT";
  label: string;
  title: string;
  divisions: string[];
  lastChangedAt: string | null;
  changeCount: number;
}

export interface CodeDetail extends CodeSummary {
  preamble: string[];
  articles: CodeArticleBrief[];
}

export interface CodeUnit {
  /** Provision key; matches CodeChange.provisionKey. */
  key: string;
  kind: string;
  label: string;
  name: string;
  text: string;
  notes: Array<{ date: { year: number; month: number; day: number }; text: string }>;
  editorial: string[];
  children: CodeUnit[];
}

export interface WordPart {
  type: "same" | "added" | "removed";
  text: string;
}

export interface CodeChange {
  articleKey: string;
  provisionKey: string;
  label: string;
  op: "MODIFIED" | "INSERTED" | "REPEALED" | "OTHER";
  effectiveDate: string;
  note: string;
  byAct: { heading: string; slug: string | null } | null;
  publication: { number: string; date: string | null } | null;
  newText: string;
  oldText: string | null;
  oldStatus: "FOUND" | "NEW_PROVISION" | "NOT_FOUND" | "PENDING";
  oldAsOf: string | null;
  oldSourceUrl: string | null;
  /** Set when the portal lists no consolidation between oldAsOf and this date. */
  oldGapUntil: string | null;
  diff: WordPart[] | null;
}

export interface CodeArticleResponse {
  code: CodeSummary;
  article: {
    key: string;
    kind: "ARTICLE" | "ANNEX" | "POINT";
    label: string;
    title: string;
    divisions: string[];
    lastChangedAt: string | null;
    body: CodeUnit;
  };
  changes: CodeChange[];
  prev: { key: string; label: string } | null;
  next: { key: string; label: string } | null;
}

export interface CodeChangesResponse {
  code: CodeSummary;
  total: number;
  page: number;
  limit: number;
  items: CodeChange[];
}

export interface CodeSearchResponse {
  query: string;
  items: Array<{
    code: string;
    articleKey: string;
    label: string;
    title: string;
    divisions: string[];
    lastChangedAt: string | null;
    snippet: string;
  }>;
}

// History by day (/v1/days).

export interface DaySummary {
  date: string;
  acts: number;
  /** Listed by Monitorul Oficial, text not yet on legislatie.just.ro. */
  pending: number;
  issues: number;
}

export interface DaysResponse {
  from: string;
  items: DaySummary[];
  nextBefore: string | null;
}

export type DayLinkKind = "AMENDS" | "REPEALS" | "APPROVES" | "IMPLEMENTS" | "CORRECTS" | "INTERPRETS";

export interface DayLink {
  kind: DayLinkKind;
  name: string;
  commonName: string | null;
  subject: string | null;
  /** Key of our consolidated code page. */
  code: string | null;
  slug: string | null;
  foundIn: "title" | "text";
  changeCount: number;
  changes: Array<{ op: "MODIFY" | "INSERT" | "REPEAL"; label: string; newText: string | null; cut: boolean }>;
}

export interface DayAct {
  slug: string;
  title: string;
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  issuer: string | null;
  sourceUrl: string;
  issue: { number: string; part: string | null } | null;
  links: DayLink[];
}

export interface DayNotice {
  id: string;
  title: string;
  issuer: string | null;
  actNumber: string | null;
  issue: { number: string; part: string | null };
  issueUrl: string;
  links: DayLink[];
}

export interface DayResponse {
  date: string;
  acts: DayAct[];
  pending: DayNotice[];
}
