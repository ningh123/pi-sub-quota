import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { anthropicProvider, fetchAnthropicUsage } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

function usageBody(fiveHour: Record<string, unknown> | null, sevenDay: Record<string, unknown> | null) {
	return { five_hour: fiveHour, seven_day: sevenDay };
}

describe("fetchAnthropicUsage", () => {
	it("maps the five-hour and seven-day windows with ISO resets", async () => {
		const fetchImpl = async () =>
			jsonResponse(
				usageBody(
					{ utilization: 42.6, resets_at: "2026-07-06T12:00:00Z" },
					{ utilization: 81, resets_at: "2026-07-11T03:00:00Z" },
				),
			);
		const snapshot = await fetchAnthropicUsage("token", { fetchImpl, now: () => 42 });
		assert.equal(snapshot.kind, "anthropic");
		assert.equal(snapshot.fetchedAt, 42);
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 43,
				resetAt: Date.parse("2026-07-06T12:00:00Z"),
				durationMs: 5 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "7d",
				usedPercent: 81,
				resetAt: Date.parse("2026-07-11T03:00:00Z"),
				durationMs: 7 * 24 * 3_600_000,
			},
		]);
	});

	it("sends the OAuth beta header and retries once without the optional query on 400/403", async () => {
		const seen: { url: string; headers: Record<string, string> }[] = [];
		let status = 400;
		const fetchImpl: typeof fetch = async (_input, init) => {
			seen.push({ url: String(_input), headers: init?.headers as Record<string, string> });
			if (status === 400) {
				status = 200;
				return jsonResponse({}, 400);
			}
			return jsonResponse(usageBody({ utilization: 10, resets_at: "2026-07-06T12:00:00Z" }, null));
		};
		const snapshot = await fetchAnthropicUsage("token", { fetchImpl, now: () => 1 });
		assert.equal(seen.length, 2);
		assert.equal(seen[0].url, "https://api.anthropic.com/api/oauth/usage?cedar_ember=1");
		assert.equal(seen[1].url, "https://api.anthropic.com/api/oauth/usage");
		assert.equal(seen[0].headers["anthropic-beta"], "oauth-2025-04-20");
		assert.equal(seen[0].headers.Authorization, "Bearer token");
		assert.equal(snapshot.items.length, 1);
	});

	it("does not retry other failures and surfaces the HTTP error", async () => {
		const calls: number[] = [];
		const fetchImpl: typeof fetch = async () => {
			calls.push(1);
			return jsonResponse({}, 500);
		};
		await assert.rejects(() => fetchAnthropicUsage("token", { fetchImpl }), /HTTP 500/);
		assert.equal(calls.length, 1);
	});

	it("skips windows without a usable utilization", async () => {
		const fetchImpl = async () => jsonResponse(usageBody({ resets_at: "2026-07-06T12:00:00Z" }, { utilization: "n/a" }));
		await assert.rejects(() => fetchAnthropicUsage("token", { fetchImpl }), /no usage windows/);
	});
});

describe("anthropicProvider", () => {
	it("matches the anthropic id and anthropic.com hosts, and requires an OAuth token", () => {
		assert.equal(anthropicProvider.matches("anthropic"), true);
		assert.equal(anthropicProvider.matches(undefined, "https://api.anthropic.com"), true);
		assert.equal(anthropicProvider.matches(undefined, "https://anthropic.company.com"), false);
		assert.equal(anthropicProvider.requiresOAuthToken, true);
	});
});
