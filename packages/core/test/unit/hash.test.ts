import { describe, expect, it } from "vitest";
import { fingerprint, sha256, stableStringify } from "../../src/hash.js";

describe("sha256", () => {
  it("matches the known vector for 'abc'", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("hashes the empty string", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("distinguishes comma-below from cedilla diacritics", () => {
    expect(sha256("ș")).not.toBe(sha256("ş"));
  });

  it("is deterministic for non-ASCII input", () => {
    expect(sha256("Președinte")).toBe(sha256("Președinte"));
    expect(sha256("Președinte")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("fingerprint", () => {
  it("is stable under key reordering, including nested objects", () => {
    expect(fingerprint({ a: 1, b: { x: 1, y: 2 } })).toBe(fingerprint({ b: { y: 2, x: 1 }, a: 1 }));
  });

  it("ignores undefined values", () => {
    expect(fingerprint({ a: 1, b: undefined })).toBe(fingerprint({ a: 1 }));
  });

  it("is order-sensitive for arrays", () => {
    expect(fingerprint([1, 2])).not.toBe(fingerprint([2, 1]));
  });

  it("differs for different values", () => {
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
  });
});

describe("stableStringify", () => {
  it("sorts keys", () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it("handles primitives and null", () => {
    expect(stableStringify(null)).toBe("null");
    expect(stableStringify("x")).toBe('"x"');
    expect(stableStringify(undefined)).toBe("null");
  });
});
