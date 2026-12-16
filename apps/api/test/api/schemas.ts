import { z } from "zod";

export const ErrorBody = z.object({ error: z.string() }).passthrough();

const check = z.object({ status: z.enum(["up", "down"]), latencyMs: z.number(), error: z.string().optional() });
export const HealthResponse = z.object({
  status: z.enum(["ok", "degraded"]),
  checks: z.object({ database: check, redis: check, search: check }),
});

export const ActSummary = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  actType: z.string(),
  rawActType: z.string().nullable(),
  actNumber: z.string().nullable(),
  actYear: z.number().int().nullable(),
  actDate: z.string().nullable(),
  title: z.string(),
  issuingAuthority: z.string().nullable(),
  publicationDate: z.string().nullable(),
  entryIntoForceDate: z.string().nullable(),
  entryIntoForceDateSource: z.string().nullable(),
  status: z.string(),
  validationStatus: z.string(),
  requiresWarning: z.boolean(),
  isIndexable: z.boolean(),
  sourceUrl: z.string().nullable(),
  lastFetchedAt: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
});

export const ActList = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  items: z.array(ActSummary),
});

export const ActDetail = ActSummary.extend({
  publication: z.object({ name: z.string().nullable(), part: z.string().nullable(), number: z.string().nullable(), date: z.string().nullable() }).nullable(),
  currentVersion: z
    .object({
      sequence: z.number().int(),
      kind: z.string(),
      contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      validationStatus: z.string(),
      fetchedAt: z.string(),
      tableOfContents: z.array(z.object({ articleKey: z.string(), heading: z.string().nullable() })),
      derivation: z.object({ parserVersion: z.number().int(), checkedParserVersion: z.number().int(), createdAt: z.iso.datetime() }).nullable(),
    })
    .nullable(),
  versionCount: z.number().int(),
  issues: z.array(z.object({ ruleCode: z.string(), severity: z.string(), message: z.string() })),
  textRecord: z
    .object({
      reference: z.string(),
      act: z.object({ slug: z.string(), title: z.string(), validationStatus: z.string(), sourceUrl: z.string() }).nullable(),
    })
    .nullable(),
});

export const VersionsList = z.object({
  actId: z.uuid(),
  currentVersionId: z.uuid().nullable(),
  items: z.array(
    z.object({
      sequence: z.number().int(),
      kind: z.string(),
      contentHash: z.string().regex(/^[0-9a-f]{64}$/),
      validationStatus: z.string(),
      fetchedAt: z.string(),
      supersededAt: z.string().nullable(),
      validFrom: z.string().nullable(),
      validTo: z.string().nullable(),
      title: z.string().nullable(),
    }),
  ),
});

export const VersionDetail = z.object({
  id: z.uuid(),
  sequence: z.number().int(),
  kind: z.string(),
  title: z.string().nullable(),
  normalizedContent: z.string().min(1),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  validationStatus: z.string(),
  fetchedAt: z.string(),
  sourceEffectiveDate: z.string().nullable(),
  isCurrent: z.boolean(),
});

export const ArticleResponse = z.object({
  act: ActSummary,
  articleKey: z.string(),
  heading: z.string().nullable(),
  content: z.string(),
  paragraphs: z.unknown(),
  contentHash: z.string(),
  version: z.object({ sequence: z.number().int(), kind: z.string() }),
});

export const AdminOverview = z.object({
  totals: z.object({ acts: z.number().int(), versions: z.number().int(), articleVersions: z.number().int(), rawDocumentsFailed: z.number().int() }),
  actsByValidationStatus: z.record(z.string(), z.number()),
  openReviewTasks: z.number().int(),
  failedImportJobs: z.number().int(),
  lastSuccessfulImport: z.object({ id: z.string(), finishedAt: z.string().nullable(), status: z.string() }).nullable(),
  sources: z.array(z.object({ code: z.string(), name: z.string(), authoritative: z.boolean() }).passthrough()),
  queue: z.record(z.string(), z.number()),
  derivations: z.object({ parserVersion: z.number().int(), outdatedVersions: z.number().int() }),
});

export const ReprocessResponse = z.object({
  parserVersion: z.number().int(),
  jobs: z.array(z.object({ importJobId: z.uuid(), sourceId: z.uuid(), outdatedVersions: z.number().int() })),
});

const ReviewVersionEvidence = z.object({
  id: z.uuid(),
  sequence: z.number().int(),
  kind: z.string(),
  validationStatus: z.string(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  fetchedAt: z.iso.datetime(),
  supersededAt: z.iso.datetime().nullable(),
  correctionReason: z.string().nullable(),
  createdByLabel: z.string().nullable(),
  isCurrent: z.boolean(),
  textLength: z.number().int().min(1),
  articles: z.number().int(),
  issues: z.array(z.object({ ruleCode: z.string(), severity: z.string(), message: z.string() })),
});

export const ReviewTaskDetail = z.object({
  task: z.object({ id: z.uuid(), kind: z.string(), status: z.string(), legalActId: z.uuid().nullable(), payload: z.unknown() }).passthrough(),
  act: z
    .object({
      id: z.uuid(),
      slug: z.string(),
      title: z.string(),
      sourceUrl: z.string().nullable(),
      validationStatus: z.string(),
      isIndexable: z.boolean(),
      currentVersionId: z.uuid().nullable(),
    })
    .nullable(),
  versions: z.array(ReviewVersionEvidence),
});

export const ClosedReviewTask = z.object({ id: z.uuid(), legalActId: z.uuid().nullable(), status: z.enum(["RESOLVED", "DISMISSED"]), resolvedAt: z.iso.datetime() });

export const SourceText = z.object({
  id: z.uuid(),
  sequence: z.number().int(),
  kind: z.string(),
  originalContent: z.string().min(1),
  originalContentHash: z.string().regex(/^[0-9a-f]{64}$/),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export const AcceptResponse = z.object({
  legalActId: z.uuid(),
  versionId: z.uuid(),
  sequence: z.number().int(),
  previousVersionId: z.uuid().nullable(),
  validationStatus: z.string(),
  actValidationStatus: z.string(),
});

export const CorrectionResponse = z.object({
  legalActId: z.uuid(),
  versionId: z.uuid(),
  sequence: z.number().int(),
  basedOnVersionId: z.uuid(),
  validationStatus: z.string(),
  assessment: z.unknown(),
});

export const PublicUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  role: z.enum(["USER", "EDITOR", "ADMIN"]),
  emailNotifications: z.boolean(),
});
export const UserResponse = z.object({ user: PublicUserSchema.passthrough() });
export const RequestLinkResponse = z.object({ sent: z.literal(true), devLink: z.string().optional() });

const ActBrief = z.object({ id: z.uuid(), slug: z.string(), title: z.string(), actType: z.string(), actNumber: z.string().nullable(), actYear: z.number().int().nullable(), validationStatus: z.string() });
export const BookmarkItem = z.object({ id: z.uuid(), articleKey: z.string().nullable(), note: z.string().nullable(), createdAt: z.iso.datetime(), act: ActBrief });
export const BookmarkList = z.object({ items: z.array(BookmarkItem) });
export const AlertList = z.object({ items: z.array(z.object({ act: ActBrief }).passthrough()) });
export const NotificationList = z.object({
  unread: z.number().int(),
  items: z.array(z.object({ id: z.uuid(), kind: z.string(), payload: z.unknown(), readAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() })),
});
export const AccountExport = z.object({
  exportedAt: z.iso.datetime(),
  user: z.object({ id: z.uuid(), email: z.string(), name: z.string().nullable(), role: z.string() }).passthrough(),
  bookmarks: z.array(z.object({ id: z.uuid(), legalActId: z.uuid() }).passthrough()),
  alerts: z.array(z.unknown()),
  notifications: z.array(z.unknown()),
  assistantConversations: z.array(z.unknown()),
  sessions: z.array(z.unknown()),
  subscriptions: z.array(z.unknown()),
});

const PlanLimitsSchema = z.object({ assistantQuestionsPerDay: z.number().int(), bookmarks: z.number().int(), alerts: z.number().int() });
export const PlansResponse = z.object({
  billingEnabled: z.boolean(),
  plans: z.array(z.object({ code: z.string(), name: z.string(), priceMonthlyRon: z.number().nullable(), features: z.array(z.string()), limits: PlanLimitsSchema })),
});
export const MyPlanResponse = z.object({
  planCode: z.string(),
  planName: z.string(),
  limits: PlanLimitsSchema,
  usage: z.object({ assistantQuestionsToday: z.number().int(), bookmarks: z.number().int(), alerts: z.number().int() }),
  billingEnabled: z.boolean(),
});

export const AskResponse = z.object({
  id: z.uuid(),
  status: z.enum(["answered", "insufficient_sources", "out_of_scope", "withheld"]),
  answer: z.string(),
  citations: z.array(
    z.object({
      n: z.number().int(),
      sourceId: z.string(),
      articleVersionId: z.uuid(),
      actId: z.uuid(),
      actSlug: z.string().min(1),
      actTitle: z.string(),
      articleKey: z.string(),
      heading: z.string().nullable(),
      quote: z.string().min(1),
      validationStatus: z.string(),
    }),
  ),
  disclaimer: z.string(),
  quota: z.object({ limit: z.number().int(), used: z.number().int(), remaining: z.number().int() }),
});
export const AssistantHistory = z.object({
  items: z.array(z.object({ id: z.uuid(), question: z.string().nullable(), status: z.string(), answer: z.string().nullable(), citations: z.array(z.unknown()), createdAt: z.iso.datetime() })),
});

// ---------- fiscal codes (consolidated forms) ----------

const CodeSummary = z.object({
  key: z.string(),
  commonName: z.string(),
  citation: z.string(),
  asOf: z.string().nullable(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  articleCount: z.number().int().optional(),
  changeCount: z.number().int().optional(),
  pendingOldTexts: z.number().int().optional(),
  sourceUrl: z.url().optional(),
  lastCheckedAt: z.string().optional(),
});
export const CodeList = z.object({ items: z.array(CodeSummary) });

export const CodeDetail = CodeSummary.extend({
  preamble: z.array(z.string()),
  articles: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(["ARTICLE", "ANNEX", "POINT"]),
      label: z.string(),
      title: z.string(),
      divisions: z.array(z.string()),
      lastChangedAt: z.string().nullable(),
      changeCount: z.number().int(),
    }),
  ),
});

type KeyedUnit = { key: string; kind: string; label: string; text: string; children: KeyedUnit[] };
const KeyedUnit: z.ZodType<KeyedUnit> = z.lazy(() =>
  z.object({ key: z.string(), kind: z.string(), label: z.string(), text: z.string(), children: z.array(KeyedUnit) }).passthrough(),
) as z.ZodType<KeyedUnit>;

const CodeChange = z.object({
  articleKey: z.string(),
  provisionKey: z.string(),
  label: z.string(),
  op: z.enum(["MODIFIED", "INSERTED", "REPEALED", "OTHER"]),
  effectiveDate: z.string(),
  note: z.string(),
  byAct: z.object({ heading: z.string(), slug: z.string().nullable() }).nullable(),
  publication: z.object({ number: z.string(), date: z.string().nullable() }).nullable(),
  newText: z.string(),
  oldText: z.string().nullable(),
  oldStatus: z.enum(["FOUND", "NEW_PROVISION", "NOT_FOUND", "PENDING"]),
  oldAsOf: z.string().nullable(),
  oldSourceUrl: z.url().nullable(),
  oldGapUntil: z.string().nullable(),
  diff: z.array(z.object({ type: z.enum(["same", "added", "removed"]), text: z.string() })).nullable(),
});

export const CodeArticleResponse = z.object({
  code: CodeSummary,
  article: z.object({
    key: z.string(),
    kind: z.enum(["ARTICLE", "ANNEX", "POINT"]),
    label: z.string(),
    title: z.string(),
    divisions: z.array(z.string()),
    lastChangedAt: z.string().nullable(),
    body: KeyedUnit,
  }),
  changes: z.array(CodeChange),
  prev: z.object({ key: z.string(), label: z.string() }).nullable(),
  next: z.object({ key: z.string(), label: z.string() }).nullable(),
});

export const CodeChangesResponse = z.object({ code: CodeSummary, total: z.number().int(), page: z.number().int(), limit: z.number().int(), items: z.array(CodeChange) });

export const CodeSearchResponse = z.object({
  query: z.string(),
  items: z.array(
    z.object({
      code: z.string(),
      articleKey: z.string(),
      label: z.string(),
      title: z.string(),
      divisions: z.array(z.string()),
      lastChangedAt: z.string().nullable(),
      snippet: z.string(),
    }),
  ),
});
