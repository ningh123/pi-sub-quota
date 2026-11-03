import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchMiniMaxQuota, minimaxProvider } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

/** One "general" lane as MiniMax reports it, values string-encoded like the real API. */
function remainsBody(overrides: Record<string, unknown> = {}) {
	return {
		base_resp: { status_code: 0, status_msg: "success" },
		data: {
			current_subscribe_title: "Token Plan Plus",
			points_balance: "14000",
			model_remains: [
				{
					model_name: "general",
					current_interval_total_count: 0,
					current_interval_usage_count: 0,
					current_interval_remaining_percent: "96",
					start_time: 1780279200000,
					end_time: 1780297200000,
					current_weekly_total_count: 0,
					current_weekly_usage_count: 0,
					current_weekly_remaining_percent: "99",
					weekly_start_time: 1780243200000,
					weekly_end_time: 1780848000000,
					...overrides,
				},
				{ model_name: "video", current_interval_remaining_percent: "10", end_time: 1780297200000 },
			],
			...overrides,
		},
	};
}

describe("fetchMiniMaxQuota", () => {
	it("turns remaining percentages into used windows from the general lane", async () => {
		const fetchImpl = async () => jsonResponse(remainsBody());
		const snapshot = await fetchMiniMaxQuota("key", { fetchImpl, now: () => 42, providerId: "minimax" });
		assert.equal(snapshot.kind, "minimax");
		assert.equal(snapshot.fetchedAt, 42);
		assert.equal(snapshot.planLevel, "Token Plan Plus");
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 4,
				resetAt: 1780297200000,
				durationMs: 5 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "7d",
				usedPercent: 1,
				resetAt: 1780848000000,
				durationMs: 7 * 24 * 3_600_000,
			},
		]);
	});

	it("prefers explicit used percentages over 100 − remaining", async () => {
		const fetchImpl = async () =>
			jsonResponse(remainsBody({ current_interval_used_percent: "31", current_weekly_used_percent: "58" }));
		const snapshot = await fetchMiniMaxQuota("key", { fetchImpl, now: () => 1, providerId: "minimax-cn" });
		assert.deepEqual(
			snapshot.items.map((item) => (item.type === "window" ? item.usedPercent : item)),
			[31, 58],
		);
	});

	it("queries the China endpoint for minimax-cn and mainland hosts", async () => {
		const seen: string[] = [];
		const fetchImpl = async (input: RequestInfo | URL) => {
			seen.push(String(input));
			return jsonResponse(remainsBody());
		};
		await fetchMiniMaxQuota("key", { fetchImpl, providerId: "minimax-cn", now: () => 1 });
		await fetchMiniMaxQuota("key", { fetchImpl, baseUrl: "https://api.minimaxi.com/anthropic", now: () => 1 });
		assert.deepEqual(seen, ["https://api.minimaxi.com/v1/token_plan/remains", "https://api.minimaxi.com/v1/token_plan/remains"]);
	});

	it("reports no windows when the general lane is missing entirely", async () => {
		const noLane = async () =>
			jsonResponse({
				base_resp: { status_code: 0 },
				data: { model_remains: [{ model_name: "video", current_interval_remaining_percent: "5" }] },
			});
		await assert.rejects(() => fetchMiniMaxQuota("key", { fetchImpl: noLane }), /no usage windows/);
	});

	it("surfaces MiniMax's in-body errors (HTTP 200 with a non-zero base_resp status)", async () => {
		// MiniMax answers authentication failures with HTTP 200 and
		// base_resp.status_code 1004 — the panel must say that, not "no windows".
		const loginFail = async () =>
			jsonResponse({ base_resp: { status_code: 1004, status_msg: "login fail: Please carry the API secret key" }, data: {} });
		await assert.rejects(() => fetchMiniMaxQuota("key", { fetchImpl: loginFail }), /MiniMax API error 1004.*login fail/);
	});
});

describe("minimaxProvider.matches", () => {
	it("maps the pi provider ids and API hosts", () => {
		assert.equal(minimaxProvider.matches("minimax"), true);
		assert.equal(minimaxProvider.matches("MiniMax-CN"), true);
		assert.equal(minimaxProvider.matches(undefined, "https://api.minimax.io/anthropic"), true);
		assert.equal(minimaxProvider.matches(undefined, "https://api.minimaxi.com/anthropic"), true);
	});

	it("rejects lookalike hosts", () => {
		assert.equal(minimaxProvider.matches(undefined, "https://minimax.company.com/v1"), false);
		assert.equal(minimaxProvider.matches(undefined, "https://minimax.io.example.org/v1"), false);
	});
});
