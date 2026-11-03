import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchOpenCodeUsage, openCodeProvider } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

describe("fetchOpenCodeUsage", () => {
	it("maps the rolling, weekly, and monthly windows with seconds-from-now resets", async () => {
		const fetchImpl = async () =>
			jsonResponse({
				usage: {
					rollingUsage: { usagePercent: 42.5, resetInSec: 3600 },
					weeklyUsage: { usagePercent: 12, resetInSec: 500_000 },
					monthlyUsage: { usagePercent: 5, resetInSec: 1_200_000 },
				},
			});
		const snapshot = await fetchOpenCodeUsage("key", { fetchImpl, now: () => 1_000_000 });
		assert.equal(snapshot.kind, "opencode-go");
		assert.equal(snapshot.fetchedAt, 1_000_000);
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 43,
				resetAt: 1_000_000 + 3_600_000,
				durationMs: 5 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "7d",
				usedPercent: 12,
				resetAt: 1_000_000 + 500_000 * 1000,
				durationMs: 7 * 24 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "30d",
				usedPercent: 5,
				resetAt: 1_000_000 + 1_200_000 * 1000,
				durationMs: 30 * 24 * 3_600_000,
			},
		]);
	});

	it("keeps the documented 0-100 percent units (0.5 stays half a percent, not 50)", async () => {
		const fetchImpl = async () => jsonResponse({ usage: { rollingUsage: { usagePercent: 0.5, resetInSec: 60 } } });
		const snapshot = await fetchOpenCodeUsage("key", { fetchImpl, now: () => 0 });
		assert.equal(snapshot.items[0].type === "window" && snapshot.items[0].usedPercent, 1); // Math.round(0.5) — still ≈ half a percent, not 50
	});

	it("reads top-level windows when the usage wrapper is absent and tolerates missing optional ones", async () => {
		const fetchImpl = async () => jsonResponse({ rollingUsage: { percent: 7, reset_in_sec: 120 }, weekly: { usedPercent: "3" } });
		const snapshot = await fetchOpenCodeUsage("key", { fetchImpl, now: () => 10 });
		assert.deepEqual(
			snapshot.items.map((item) => (item.type === "window" ? [item.label, item.usedPercent, item.resetAt] : item)),
			[
				["5h", 7, 10 + 120_000],
				["7d", 3, undefined],
			],
		);
	});

	it("reports no windows when the response carries none", async () => {
		const empty = async () => jsonResponse({ usage: {} });
		await assert.rejects(() => fetchOpenCodeUsage("key", { fetchImpl: empty }), /no usage windows/);

		const noSubscription = async () => jsonResponse({ type: "error", error: { type: "AuthError" } }, 401);
		await assert.rejects(() => fetchOpenCodeUsage("key", { fetchImpl: noSubscription }), /HTTP 401/);
	});
});

describe("openCodeProvider.matches", () => {
	it("maps the opencode-go id and Go inference paths", () => {
		assert.equal(openCodeProvider.matches("opencode-go"), true);
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.ai/inference/go/openai/v1"), true);
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.ai/inference/go/google/v1beta"), true);
		assert.equal(openCodeProvider.requiresOAuthToken, undefined);
	});

	it("leaves the pay-as-you-go surface out: the plain opencode id and inference paths without a go segment", () => {
		// PAYG burns prepaid balance, which OpenCode does not expose to API
		// keys — matching it would only ever produce error rows.
		assert.equal(openCodeProvider.matches("opencode"), false);
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.ai/inference/openai/v1"), false);
		// "google" contains "go" but is not the Go segment.
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.ai/inference/google/v1beta"), false);
	});

	it("rejects lookalike hosts", () => {
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.company.com/v1"), false);
		assert.equal(openCodeProvider.matches(undefined, "https://opencode.ai.example.org/v1"), false);
	});
});
