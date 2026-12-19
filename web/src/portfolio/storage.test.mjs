import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDemoPortfolioState } from "./fixtures.ts";
import {
  buildInvalidBackupFilename,
  loadPortfolioState,
  parsePortfolioImport,
  recoverPortfolioState,
  savePortfolioState,
  validatePortfolioState,
} from "./storage.ts";

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const writes = [];
  return {
    writes,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      writes.push([key, value]);
      map.set(key, value);
    },
  };
}

describe("loadPortfolioState and savePortfolioState safety", () => {
  it("loads fictional demo in memory on empty storage without writing to storage", () => {
    const store = makeMemoryStorage();
    const res = loadPortfolioState(store);
    assert.equal(res.status, "empty_demo");
    assert.equal(res.storageWarning, null);
    assert.equal(res.invalidRawData, null);
    assert.ok(res.state.sites.length > 0);
    assert.equal(store.writes.length, 0);
  });

  it("loads valid persisted state without rewriting storage", () => {
    const demo = createDemoPortfolioState();
    const serialized = JSON.stringify(demo);
    const store = makeMemoryStorage({ "urjalens-portfolio-v1": serialized });
    const res = loadPortfolioState(store);
    assert.equal(res.status, "loaded_local");
    assert.equal(res.storageWarning, null);
    assert.equal(res.invalidRawData, null);
    assert.equal(res.state.sites.length, demo.sites.length);
    assert.equal(store.writes.length, 0);
  });

  it("preserves malformed JSON verbatim as invalid_data instead of overwriting", () => {
    const corrupt = '{"version":1,"sites":[{"id":"s1",BROKEN';
    const store = makeMemoryStorage({ "urjalens-portfolio-v1": corrupt });
    const res = loadPortfolioState(store);
    assert.equal(res.status, "invalid_data");
    assert.equal(res.invalidRawData, corrupt);
    assert.ok(res.storageWarning?.includes("invalid JSON"));
    assert.equal(store.writes.length, 0);
    assert.equal(store.getItem("urjalens-portfolio-v1"), corrupt);
  });

  it("preserves schema-invalid payloads verbatim as invalid_data instead of overwriting", () => {
    const demo = createDemoPortfolioState();
    const bad = {
      ...demo,
      monthlyRecords: [{ ...demo.monthlyRecords[0], gridKwh: "oops" }],
    };
    const raw = JSON.stringify(bad);
    const store = makeMemoryStorage({ "urjalens-portfolio-v1": raw });
    const res = loadPortfolioState(store);
    assert.equal(res.status, "invalid_data");
    assert.equal(res.invalidRawData, raw);
    assert.ok(res.storageWarning?.includes("NOT been overwritten"));
    assert.equal(store.writes.length, 0);
  });

  it("reports storage_unavailable cleanly when storage throws or is absent", () => {
    const throwingStore = {
      getItem() {
        throw new Error("blocked");
      },
    };
    const res = loadPortfolioState(throwingStore);
    assert.equal(res.status, "storage_unavailable");
    assert.equal(res.invalidRawData, null);
    assert.ok(res.storageWarning?.includes("unavailable"));
    assert.ok(savePortfolioState(createDemoPortfolioState(), null));
  });

  it("builds deterministic raw backup filenames", () => {
    const name = buildInvalidBackupFilename(new Date("2026-12-19T08:00:00Z"));
    assert.equal(name, "urjalens-portfolio-invalid-backup-2026-12-19.json");
  });
});

describe("recoverPortfolioState", () => {
  it("salvages valid records while skipping invalid, duplicate, and orphaned entries", () => {
    const demo = createDemoPortfolioState();
    const validSite = demo.sites[0];
    const validRec = demo.monthlyRecords[0];
    const badPayload = {
      version: 1,
      updatedAt: "2026-11-30T10:00:00Z",
      sites: [validSite, { id: "", name: "Bad site" }],
      monthlyRecords: [
        validRec,
        { ...validRec, id: "dup-month" },
        { ...validRec, id: "orphan", siteId: "missing-site", month: "2026-01" },
        { ...validRec, id: "bad-feeders", month: "2026-02", feeders: {} },
      ],
      equipmentReadings: [demo.equipmentReadings[0]],
      teamActions: [demo.teamActions[0]],
    };

    // Strict validator still rejects the whole payload.
    assert.equal(validatePortfolioState(badPayload), null);

    const recovered = recoverPortfolioState(JSON.stringify(badPayload));
    assert.equal(recovered.error, null);
    assert.ok(recovered.state);
    assert.equal(recovered.state.sites.length, 1);
    assert.equal(recovered.state.monthlyRecords.length, 1);
    assert.equal(recovered.state.equipmentReadings.length, 1);
    assert.equal(recovered.state.teamActions.length, 1);
    assert.equal(recovered.skippedCount, 4);
    assert.ok(validatePortfolioState(recovered.state));
  });

  it("returns explicit error for unparseable JSON", () => {
    const res = recoverPortfolioState("{not json");
    assert.equal(res.state, null);
    assert.ok(res.error?.includes("not valid JSON"));
  });

  it("returns explicit error when no valid records remain", () => {
    const res = recoverPortfolioState(JSON.stringify({ version: 1, sites: [{}] }));
    assert.equal(res.state, null);
    assert.ok(res.error?.includes("No valid portfolio records"));
  });

  it("preserves strict parsePortfolioImport rejection on invalid payloads", () => {
    const demo = createDemoPortfolioState();
    const corrupt = JSON.stringify({
      ...demo,
      sites: [...demo.sites, demo.sites[0]],
    });
    const parsed = parsePortfolioImport(corrupt);
    assert.equal(parsed.state, null);
    assert.ok(parsed.error);
  });
});
