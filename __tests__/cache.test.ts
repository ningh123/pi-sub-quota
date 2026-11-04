import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	CACHE_VERSION,
	emptyCache,
	freshSnapshot,
	isNewerCacheFile,
	nextFetchAt,
	parseCache,
	requestDue,
	serializeCache,
} from "../cache.ts";
import type { QuotaSnapshot } from "../providers/index.ts";

const zaiSnapshot: QuotaSnapshot = {
	kind: "zai",
	fetchedAt: 1_000,
	items: [
		{ type: "window", resource: "tokens", label: "5h", usedPercent: 2, resetAt: 61_000 },
		{ type: "window", resource: "tokens", label: "7d", usedPercent: 56, resetAt: 361_000 },
	],
};
const deepseekSnapshot: QuotaSnapshot = {
	kind: "deepseek",
	fetchedAt: 2_000,
	items: [{ type: "balance", symbol: "¥", total: 19.67, granted: 1 }],
};

describe("parseCache", () => {
	it("round-trips through serializeCache", () => {
		const cache = emptyCache();
		cache.snapshots.zai = zaiSnapshot;
		cache.snapshots.deepseek = deepseekSnapshot;
		const parsed = parseCache(serializeCache(cache));
		assert.deepEqual(parsed, cache);
	});

	it("returns an empty cache for missing, corrupt, or foreign input", () => {
		assert.deepEqual(parseCache(undefined), emptyCache());
		assert.deepEqual(parseCache("not json"), emptyCache());
		assert.deepEqual(parseCache(`{"version": 99, "snapshots": {}}`), emptyCache());
		assert.deepEqual(parseCache(`{"version": 1, "snapshots": {}}`), emptyCache());
	});

	it("drops invalid kinds and malformed snapshots but keeps the rest", () => {
		const text = JSON.stringify({
			version: 2,
			snapshots: {
				anthropic: { kind: "zai", fetchedAt: 1, windows: [] },
				zai: { fetchedAt: "not-a-number", items: [] },
				deepseek: deepseekSnapshot,
			},
		});
		const parsed = parseCache(text);
		assert.deepEqual(parsed.snapshots, { deepseek: deepseekSnapshot });
	});

	it("drops snapshots whose items are corrupted, so renders can trust item shapes", () => {
		// A hand-edited or foreign-written cache file must never crash the footer.
		const text = JSON.stringify({
			version: 2,
			snapshots: {
				zai: { kind: "zai", fetchedAt: 1, items: [null] },
				kimi: { kind: "kimi", fetchedAt: 2, items: [{ type: "weird" }, {}] },
				deepseek: { kind: "deepseek", fetchedAt: 3, items: [{ type: "balance", symbol: "¥", total: "x", granted: 0 }] },
			},
		});
		assert.deepEqual(parseCache(text).snapshots, {});
	});

	it("validates window labels, resources, durations, tool breakdowns, and balance symbols", () => {
		// Every field the renderers call string/array methods on must be the
		// right type, or a corrupted file could crash /quota and the footer.
		const bad = (over: Record<string, unknown>) => ({
			type: "window",
			resource: "mcp",
			label: "mcp",
			usedPercent: 1,
			...over,
		});
		const text = JSON.stringify({
			version: 2,
			snapshots: {
				zai: {
					kind: "zai",
					fetchedAt: 1,
					items: [
						bad({ label: 5 }),
						bad({ resource: "gpu" }),
						bad({ durationMs: "soon" }),
						bad({ tools: "corrupted" }),
						bad({ tools: [{ modelCode: "x" }] }),
						bad({ tools: [{ modelCode: "x", usage: "many" }] }),
						{ type: "balance", symbol: 1, total: 1, granted: 0 },
					],
				},
			},
		});
		assert.deepEqual(parseCache(text).snapshots, {});
	});

	it("keeps snapshots with valid tool breakdowns and string plan levels", () => {
		const snapshot = {
			kind: "zai",
			fetchedAt: 1,
			planLevel: "max",
			items: [
				{
					type: "window",
					resource: "mcp",
					label: "mcp",
					usedPercent: 1,
					resetAt: 61_000,
					durationMs: 86_400_000,
					tools: [{ modelCode: "search-prime", usage: 3 }],
				},
			],
		};
		const parsed = parseCache(JSON.stringify({ version: 2, snapshots: { zai: snapshot } }));
		assert.deepEqual(parsed.snapshots, { zai: snapshot });
	});

	it("rejects non-string plan levels that would crash displayPlanLevel", () => {
		const text = JSON.stringify({ version: 2, snapshots: { zai: { kind: "zai", fetchedAt: 1, planLevel: 42, items: [] } } });
		assert.deepEqual(parseCache(text).snapshots, {});
	});

	it("rejects non-finite numbers that survive JSON parsing (1e999 → Infinity)", () => {
		// Written as raw JSON so 1e999 really parses to Infinity.
		const infiniteReset =
			'{"version":2,"snapshots":{"zai":{"kind":"zai","fetchedAt":1,"items":[{"type":"window","resource":"tokens","label":"5h","usedPercent":10,"resetAt":1e999}]}}}';
		assert.deepEqual(parseCache(infiniteReset).snapshots, {});
		const infinitePercent = '{"version":2,"snapshots":{"zai":{"kind":"zai","fetchedAt":1e999,"items":[]}}}';
		assert.deepEqual(parseCache(infinitePercent).snapshots, {});
		// The same snapshot with finite values stays.
		const finite = JSON.stringify({ version: 2, snapshots: { zai: zaiSnapshot } });
		assert.deepEqual(parseCache(finite).snapshots, { zai: zaiSnapshot });
	});

	describe("lastRequests", () => {
		it("round-trips through serializeCache", () => {
			const cache = emptyCache();
			cache.snapshots.zai = zaiSnapshot;
			cache.lastRequests = { zai: 1_000, kimi: 2_000 };
			const parsed = parseCache(serializeCache(cache));
			assert.deepEqual(parsed, cache);
		});

		it("drops unknown kinds and non-finite times but keeps the rest", () => {
			const text = JSON.stringify({
				version: 2,
				snapshots: {},
				lastRequests: { zai: 1_000, "some-unknown-provider": 2_000, kimi: "soon", deepseek: Number.NaN },
			});
			const parsed = parseCache(text);
			assert.deepEqual(parsed.lastRequests, { zai: 1_000 });
		});

		it("stays optional so older files keep parsing", () => {
			const parsed = parseCache(JSON.stringify({ version: 2, snapshots: { zai: zaiSnapshot } }));
			assert.equal(parsed.lastRequests, undefined);
			assert.deepEqual(parsed.snapshots, { zai: zaiSnapshot });
		});
	});
});

describe("requestDue", () => {
	const interval = 60_000;

	it("is due without a recorded request and once the interval has passed", () => {
		assert.equal(requestDue(undefined, 0, interval), true);
		assert.equal(requestDue(1_000, 1_000 + interval, interval), true);
		assert.equal(requestDue(1_000, 1_000 + interval + 1, interval), true);
	});

	it("is not due inside the interval", () => {
		assert.equal(requestDue(1_000, 1_000, interval), false);
		assert.equal(requestDue(1_000, 1_000 + interval - 1, interval), false);
	});

	it("tolerates clock skew from the future", () => {
		// A lastRequest slightly in the future (clock skew) has negative age,
		// which still counts as inside the interval.
		assert.equal(requestDue(2_000, 1_000, interval), false);
	});
});

describe("nextFetchAt", () => {
	const gate = { ttlMs: 300_000, minIntervalMs: 60_000 };
	const now = 1_000_000;

	it("returns undefined when no gate is closed (a fetch may start now)", () => {
		assert.equal(nextFetchAt(undefined, undefined, now, gate), undefined);
		// Snapshot past its TTL and last attempt past the interval.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 400_000 }, now - 400_000, now, gate), undefined);
	});

	it("waits for the snapshot TTL when it is the only closed gate", () => {
		// A 40s-old snapshot with no recorded attempt at all.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 40_000 }, undefined, now, gate), now + 260_000);
		// An attempt long past the interval is open and must not pull the time forward.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 40_000 }, now - 90_000, now, gate), now + 260_000);
	});

	it("waits for the request interval when it is the only closed gate", () => {
		// Nothing shown, and the last attempt was 10s ago.
		assert.equal(nextFetchAt(undefined, now - 10_000, now, gate), now + 50_000);
		// A stale snapshot is open and must not add a TTL wait on top.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 400_000 }, now - 10_000, now, gate), now + 50_000);
	});

	it("takes the later of two closed gates", () => {
		// Snapshot 10s old, attempt 50s ago: the TTL outlasts the interval.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 10_000 }, now - 50_000, now, gate), now + 290_000);
		// Snapshot 4m50s old, attempt 5s ago: the interval outlasts the TTL.
		assert.equal(nextFetchAt({ ...zaiSnapshot, fetchedAt: now - 290_000 }, now - 5_000, now, gate), now + 55_000);
	});

	it("never schedules a time already in the past", () => {
		const dueAt = nextFetchAt({ ...zaiSnapshot, fetchedAt: now }, undefined, now, gate);
		assert.ok(dueAt !== undefined && dueAt > now);
	});
});

describe("isNewerCacheFile", () => {
	it("flags only files written by a newer cache format", () => {
		assert.equal(isNewerCacheFile(undefined), false);
		assert.equal(isNewerCacheFile("not json"), false);
		assert.equal(isNewerCacheFile(JSON.stringify({ version: CACHE_VERSION, snapshots: {} })), false);
		assert.equal(isNewerCacheFile(JSON.stringify({ version: CACHE_VERSION + 1, snapshots: {} })), true);
		assert.equal(isNewerCacheFile(JSON.stringify({ version: "2" })), false);
	});
});

describe("freshSnapshot", () => {
	const ttl = 300_000;

	it("accepts snapshots inside the TTL and rejects older ones", () => {
		assert.equal(freshSnapshot(zaiSnapshot, 1_000 + ttl - 1, ttl), true);
		assert.equal(freshSnapshot(zaiSnapshot, 1_000 + ttl, ttl), false);
		assert.equal(freshSnapshot(zaiSnapshot, 1_000 + ttl + 1, ttl), false);
	});

	it("rejects missing snapshots and tolerates clock skew from the future", () => {
		assert.equal(freshSnapshot(undefined, 1_000, ttl), false);
		// A fetchedAt slightly in the future (clock skew) has negative age, which still counts as fresh.
		assert.equal(freshSnapshot(zaiSnapshot, 0, ttl), true);
	});
});
