import { describe, expect, it } from "vitest";
import { IngestJobSchema, ReprocessJobSchema, SearchQuerySchema } from "../../src/queues.js";

describe("SearchQuerySchema", () => {
  it("accepts a title", () => {
    expect(SearchQuerySchema.safeParse({ title: "codul muncii" }).success).toBe(true);
  });
  it("accepts number and year", () => {
    expect(SearchQuerySchema.safeParse({ number: 53, year: 2003 }).success).toBe(true);
  });
  it("rejects an empty query", () => {
    expect(SearchQuerySchema.safeParse({}).success).toBe(false);
  });
  it("rejects unknown keys", () => {
    expect(SearchQuerySchema.safeParse({ title: "abc", extra: 1 }).success).toBe(false);
  });
  it.each([1799, 2101, 2003.5])("rejects year %s", (year) => {
    expect(SearchQuerySchema.safeParse({ year }).success).toBe(false);
  });
  it("rejects a too-short title", () => {
    expect(SearchQuerySchema.safeParse({ title: "a" }).success).toBe(false);
  });
});

describe("IngestJobSchema", () => {
  const base = { providerCode: "fixture:x", query: { title: "abc" }, maxPages: 1 };
  it("accepts a uuid importJobId", () => {
    expect(IngestJobSchema.safeParse({ ...base, importJobId: "0b6f8f0e-3c4d-4f6a-9d2e-1a2b3c4d5e6f" }).success).toBe(true);
  });
  it("rejects a non-uuid importJobId", () => {
    expect(IngestJobSchema.safeParse({ ...base, importJobId: "nope" }).success).toBe(false);
  });
  it("rejects a missing importJobId", () => {
    expect(IngestJobSchema.safeParse(base).success).toBe(false);
  });
});

describe("IngestJobSchema resume", () => {
  const base = {
    importJobId: "0b6f8f0e-3c4d-4f6a-9d2e-1a2b3c4d5e6f",
    providerCode: "fixture:x",
    query: { title: "abc" },
    maxPages: 1,
  };
  it.each([true, false])("accepts resume %s", (resume) => {
    expect(IngestJobSchema.safeParse({ ...base, resume }).success).toBe(true);
  });
  it("treats resume as optional", () => {
    expect(IngestJobSchema.parse(base).resume).toBeUndefined();
  });
  it("rejects a non-boolean resume", () => {
    expect(IngestJobSchema.safeParse({ ...base, resume: "yes" }).success).toBe(false);
  });
});

describe("ReprocessJobSchema", () => {
  const ids = {
    importJobId: "0b6f8f0e-3c4d-4f6a-9d2e-1a2b3c4d5e6f",
    sourceId: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  };
  it("accepts the minimal payload", () => {
    expect(ReprocessJobSchema.safeParse(ids).success).toBe(true);
  });
  it("accepts every option", () => {
    const full = { ...ids, legalActIds: [ids.sourceId], limit: 500, dryRun: true };
    expect(ReprocessJobSchema.parse(full)).toEqual(full);
  });
  it("rejects unknown keys", () => {
    expect(ReprocessJobSchema.safeParse({ ...ids, extra: 1 }).success).toBe(false);
  });
  it.each(["importJobId", "sourceId"])("rejects a non-uuid %s", (key) => {
    expect(ReprocessJobSchema.safeParse({ ...ids, [key]: "nope" }).success).toBe(false);
  });
  it("rejects a non-uuid legalActIds entry", () => {
    expect(ReprocessJobSchema.safeParse({ ...ids, legalActIds: ["nope"] }).success).toBe(false);
  });
  it("rejects an empty legalActIds", () => {
    expect(ReprocessJobSchema.safeParse({ ...ids, legalActIds: [] }).success).toBe(false);
  });
  it.each([0, 10_001, 1.5])("rejects limit %s", (limit) => {
    expect(ReprocessJobSchema.safeParse({ ...ids, limit }).success).toBe(false);
  });
  it.each([1, 10_000])("accepts limit %s", (limit) => {
    expect(ReprocessJobSchema.safeParse({ ...ids, limit }).success).toBe(true);
  });
});
