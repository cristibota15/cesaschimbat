import { describe, expect, it } from "vitest";
import { atMostFourRunsADay, loadConfig } from "../../src/config.js";

const base = { DATABASE_URL: "postgres://x", REDIS_URL: "redis://x", JUST_RO_USER_AGENT: "lege-test/1.0", MEILI_MASTER_KEY: "0123456789abcdef" };

describe("MO_LATEST_CRON", () => {
  it("defaults to four reads a day", () => {
    expect(loadConfig(base).MO_LATEST_CRON).toBe("5 6,10,14,18 * * *");
  });

  it("allows one minute and at most four listed hours, every day", () => {
    for (const ok of ["7 9,13,17,22 * * *", "0 12 * * *", "30 8,20 * * *"]) expect(atMostFourRunsADay(ok)).toBe(true);
    for (const bad of ["7 8-23 * * *", "7 * * * *", "*/5 9 * * *", "7 1,2,3,4,5 * * *", "7 9 * * 1-5", "7,37 9 * * *"]) {
      expect(atMostFourRunsADay(bad)).toBe(false);
    }
    expect(() => loadConfig({ ...base, MO_LATEST_CRON: "7 8-23 * * *" })).toThrow(/At most four runs a day/);
  });
});
