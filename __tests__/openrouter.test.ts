import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchOpenRouterCredits, openrouterProvider } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

describe("fetchOpenRouterCredits", () => {
	it("shows purchased credits minus usage as the spendable balance", async () => {
		const fetchImpl = async () => jsonResponse({ data: { total_credits: 10, total_usage: 3.25 } });
		const snapshot = await fetchOpenRouterCredits("key", { fetchImpl, now: () => 42 });
		assert.equal(snapshot.kind, "openrouter");
		assert.equal(snapshot.fetchedAt, 42);
		assert.deepEqual(snapshot.items, [{ type: "balance", symbol: "$", total: 6.75, granted: 0 }]);
	});

	it("keeps a zero balance when everything is spent, but rejects empty responses", async () => {
		const spent = async () => jsonResponse({ data: { total_credits: 10, total_usage: 10 } });
		assert.deepEqual(await fetchOpenRouterCredits("key", { fetchImpl: spent, now: () => 1 }).then((s) => s.items), [
			{ type: "balance", symbol: "$", total: 0, granted: 0 },
		]);

		const empty = async () => jsonResponse({ data: {} });
		await assert.rejects(() => fetchOpenRouterCredits("key", { fetchImpl: empty }), /no credit data/);
	});
});

describe("openrouterProvider.matches", () => {
	it("maps the openrouter id and host, rejecting lookalikes", () => {
		assert.equal(openrouterProvider.matches("openrouter"), true);
		assert.equal(openrouterProvider.matches(undefined, "https://openrouter.ai/api/v1"), true);
		assert.equal(openrouterProvider.matches(undefined, "https://openrouter.company.com/v1"), false);
	});
});
