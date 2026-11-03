import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchMoonshotBalance, moonshotProvider } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

describe("fetchMoonshotBalance", () => {
	it("splits the balance into spendable and voucher parts in CNY for the China region", async () => {
		const fetchImpl = async () => jsonResponse({ available_balance: 19.67, voucher_balance: 1, cash_balance: 18.67 });
		const snapshot = await fetchMoonshotBalance("key", { fetchImpl, now: () => 42, providerId: "moonshotai-cn" });
		assert.equal(snapshot.kind, "moonshot");
		assert.equal(snapshot.fetchedAt, 42);
		assert.deepEqual(snapshot.items, [{ type: "balance", symbol: "¥", total: 19.67, granted: 1 }]);
	});

	it("reports USD for the global region, also via the base-URL fallback", async () => {
		const fetchImpl = async () => jsonResponse({ available_balance: 2.5, voucher_balance: 0 });
		const byId = await fetchMoonshotBalance("key", { fetchImpl, providerId: "moonshotai", now: () => 1 });
		assert.deepEqual(byId.items, [{ type: "balance", symbol: "$", total: 2.5, granted: 0 }]);

		const byUrl = await fetchMoonshotBalance("key", { fetchImpl, baseUrl: "https://api.moonshot.ai/v1", now: () => 1 });
		assert.deepEqual(byUrl.items, [{ type: "balance", symbol: "$", total: 2.5, granted: 0 }]);
	});

	it("picks the China endpoint from a moonshot.cn base URL", async () => {
		const seen: string[] = [];
		const fetchImpl = async (input: RequestInfo | URL) => {
			seen.push(String(input));
			return jsonResponse({ available_balance: 1, voucher_balance: 0, cash_balance: 1 });
		};
		await fetchMoonshotBalance("key", { fetchImpl, baseUrl: "https://api.moonshot.cn/v1", now: () => 1 });
		assert.equal(seen[0], "https://api.moonshot.cn/v1/users/me/balance");
	});

	it("treats a response without any balance as an error", async () => {
		const bogus = async () => jsonResponse({ available_balance: 0, voucher_balance: 0, cash_balance: 0 });
		await assert.rejects(() => fetchMoonshotBalance("key", { fetchImpl: bogus }), /no balance/);
	});
});

describe("moonshotProvider.matches", () => {
	it("maps the pi provider ids and platform hosts", () => {
		assert.equal(moonshotProvider.matches("moonshotai"), true);
		assert.equal(moonshotProvider.matches("MoonshotAI-CN"), true);
		assert.equal(moonshotProvider.matches(undefined, "https://api.moonshot.cn/v1"), true);
		assert.equal(moonshotProvider.matches(undefined, "https://api.moonshot.ai/v1"), true);
	});

	it("does not claim the Kimi coding plan hosts or lookalike domains", () => {
		// The coding plan (kimi.com) is a different account and wallet, and a
		// substring match would send a Moonshot key to an unrelated host.
		assert.equal(moonshotProvider.matches("kimi-coding"), false);
		assert.equal(moonshotProvider.matches(undefined, "https://api.kimi.com/coding/v1"), false);
		assert.equal(moonshotProvider.matches(undefined, "https://moonshot.cn.example.org/v1"), false);
	});
});
