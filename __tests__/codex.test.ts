import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { codexProvider, fetchCodexUsage } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

function usageBody() {
	return {
		account_id: "acc-1",
		plan_type: "pro",
		rate_limit: {
			primary_window: { used_percent: 15, reset_at: 1735401600, limit_window_seconds: 18000 },
			secondary_window: { used_percent: 64, reset_at: 1735948800, limit_window_seconds: 604800 },
		},
		credits: { balance: 4.2 },
	};
}

describe("fetchCodexUsage", () => {
	it("maps the session and weekly windows, the plan type, and the credits balance", async () => {
		const fetchImpl = async () => jsonResponse(usageBody());
		const snapshot = await fetchCodexUsage("token", { fetchImpl, now: () => 42 });
		assert.equal(snapshot.kind, "codex");
		assert.equal(snapshot.fetchedAt, 42);
		assert.equal(snapshot.planLevel, "pro");
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 15,
				resetAt: 1735401600 * 1000,
				durationMs: 5 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "7d",
				usedPercent: 64,
				resetAt: 1735948800 * 1000,
				durationMs: 7 * 24 * 3_600_000,
			},
			{ type: "balance", symbol: "$", total: 4.2, granted: 0, label: "credits" },
		]);
	});

	it("passes the stored account id as ChatGPT-Account-Id", async () => {
		const seen: Record<string, string> = {};
		const fetchImpl: typeof fetch = async (_input, init) => {
			Object.assign(seen, init?.headers as Record<string, string>);
			return jsonResponse(usageBody());
		};
		await fetchCodexUsage("token", { fetchImpl, accountId: "acc-1", now: () => 1 });
		assert.equal(seen.Authorization, "Bearer token");
		assert.equal(seen["ChatGPT-Account-Id"], "acc-1");
	});

	it("omits the header and the balance when neither is reported", async () => {
		const seen: Record<string, string> = {};
		const fetchImpl: typeof fetch = async (_input, init) => {
			Object.assign(seen, init?.headers as Record<string, string>);
			return jsonResponse({
				plan_type: "plus",
				rate_limit: { primary_window: { used_percent: 3, reset_at: 1735401600, limit_window_seconds: 18000 } },
			});
		};
		const snapshot = await fetchCodexUsage("token", { fetchImpl, now: () => 1 });
		assert.equal(seen["ChatGPT-Account-Id"], undefined);
		assert.equal(snapshot.items.length, 1);
	});

	it("reports no windows when the rate limits are missing", async () => {
		const free = async () => jsonResponse({ plan_type: "free" });
		await assert.rejects(() => fetchCodexUsage("token", { fetchImpl: free }), /no usage windows/);
	});
});

describe("codexProvider", () => {
	it("matches the codex ids and chatgpt.com codex paths, and requires an OAuth token", () => {
		assert.equal(codexProvider.matches("openai-codex"), true);
		assert.equal(codexProvider.matches("codex"), true);
		assert.equal(codexProvider.matches(undefined, "https://chatgpt.com/backend-api/codex/responses"), true);
		// The API-key surface on api.openai.com is pay-as-you-go, not the plan.
		assert.equal(codexProvider.matches(undefined, "https://api.openai.com/v1"), false);
		assert.equal(codexProvider.matches("openai"), false);
		assert.equal(codexProvider.requiresOAuthToken, true);
	});
});
