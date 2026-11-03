/**
 * OpenRouter: prepaid credits from `/api/v1/credits`, one call with the
 * platform API key. `total_credits` counts purchased and granted credits
 * together, `total_usage` what has been spent, so the spendable balance is
 * the difference; the API does not split granted from purchased. Endpoint
 * details follow CodexBar's documented API.
 */

import { fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaProvider, QuotaSnapshot } from "./types.ts";

const OPENROUTER_CREDITS_URL = "https://openrouter.ai/api/v1/credits";
const OPENROUTER_PROVIDER_IDS = new Set(["openrouter"]);

interface OpenRouterCreditsResponse {
	data?: {
		total_credits?: number | string;
		total_usage?: number | string;
	};
}

/** Positive finite amount in USD; OpenRouter reports plain currency units. */
function parseAmount(value: number | string | undefined): number {
	const n = Number(value);
	return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Fetch the OpenRouter credit balance: `total` is what is left to spend
 * (credits minus usage). The API cannot split granted credits out, so the
 * granted part stays zero rather than guessing.
 */
export async function fetchOpenRouterCredits(apiKey: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const body = (await fetchJson(OPENROUTER_CREDITS_URL, apiKey, opts)) as OpenRouterCreditsResponse;
	const credits = parseAmount(body?.data?.total_credits);
	const usage = parseAmount(body?.data?.total_usage);
	if (credits <= 0 && usage <= 0) throw new Error("OpenRouter credits response had no credit data");
	return {
		kind: "openrouter",
		fetchedAt: (opts.now ?? Date.now)(),
		items: [{ type: "balance", symbol: "$", total: Math.max(0, credits - usage), granted: 0 }],
	};
}

export const openrouterProvider: QuotaProvider = {
	kind: "openrouter",
	planLabel: "pay as you go",
	matches(providerId, baseUrl) {
		if (providerId && OPENROUTER_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be openrouter.ai (or a subdomain) — substring matching
		// would also catch hosts like openrouter.company.com.
		return hostMatchesApex(urlParts(baseUrl)?.host, ["openrouter.ai"]);
	},
	fetchQuota: fetchOpenRouterCredits,
};
