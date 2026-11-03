/**
 * Moonshot / Kimi Open Platform: prepaid pay-as-you-go balance from
 * `/v1/users/me/balance`, one call with the platform API key. This is the
 * billing surface of api.moonshot.cn / api.moonshot.ai — a separate account
 * and wallet from the Kimi coding plan (api.kimi.com), so it shows a balance
 * and never a plan. Endpoint details follow CodexBar's documented API.
 */

import { fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaProvider, QuotaSnapshot } from "./types.ts";

/** Region endpoints; the same key only works against the region that issued it. */
const MOONSHOT_BALANCE_URLS = {
	cn: "https://api.moonshot.cn/v1/users/me/balance",
	global: "https://api.moonshot.ai/v1/users/me/balance",
} as const;
/** Currency by region: the mainland platform bills in CNY, the global one in USD. */
const MOONSHOT_SYMBOLS = { cn: "¥", global: "$" } as const;
const MOONSHOT_PROVIDER_IDS = new Set(["moonshotai", "moonshotai-cn", "moonshot"]);

interface MoonshotBalanceResponse {
	available_balance?: number | string;
	voucher_balance?: number | string;
	cash_balance?: number | string;
}

/** Positive finite balance value; Moonshot reports plain currency units. */
function parseAmount(value: number | string | undefined): number {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Region for a provider id or custom base URL: mainland hosts serve CNY, the global ones USD. */
function moonshotRegion(providerId: string | undefined, baseUrl: string | undefined): "cn" | "global" {
	if (providerId?.toLowerCase().endsWith("-cn")) return "cn";
	const host = urlParts(baseUrl)?.host;
	if (hostMatchesApex(host, ["moonshot.cn"])) return "cn";
	return "global";
}

/**
 * Fetch the Moonshot platform balance: `total` is what is spendable right
 * now, `granted` the voucher (promotional) part of it.
 */
export async function fetchMoonshotBalance(apiKey: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const region = moonshotRegion(opts.providerId, opts.baseUrl);
	const body = (await fetchJson(MOONSHOT_BALANCE_URLS[region], apiKey, opts)) as MoonshotBalanceResponse;
	const available = parseAmount(body?.available_balance);
	if (available <= 0 && parseAmount(body?.voucher_balance) <= 0 && parseAmount(body?.cash_balance) <= 0) {
		throw new Error("Moonshot balance response had no balance");
	}
	return {
		kind: "moonshot",
		fetchedAt: (opts.now ?? Date.now)(),
		items: [{ type: "balance", symbol: MOONSHOT_SYMBOLS[region], total: available, granted: parseAmount(body?.voucher_balance) }],
	};
}

export const moonshotProvider: QuotaProvider = {
	kind: "moonshot",
	planLabel: "pay as you go",
	matches(providerId, baseUrl) {
		if (providerId && MOONSHOT_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be moonshot.cn / moonshot.ai (or a subdomain) — the Open
		// Platform API hosts, distinct from the coding plan's kimi.com / kimi.ai.
		return hostMatchesApex(urlParts(baseUrl)?.host, ["moonshot.cn", "moonshot.ai"]);
	},
	fetchQuota: fetchMoonshotBalance,
};
