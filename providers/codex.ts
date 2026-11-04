/**
 * OpenAI Codex subscription plans (ChatGPT Plus / Pro): `GET
 * chatgpt.com/backend-api/wham/usage` reports the plan type, the session
 * (primary) and weekly (secondary) windows with used percentages and epoch
 * resets in seconds, and the remaining credits balance. The endpoint only
 * accepts the OAuth access token pi stores for a Codex subscription login
 * — an API-key entry can never query it, so the provider is registered
 * with requiresOAuthToken. Endpoint details follow CodexBar's documented
 * API.
 */

import { clampPercent, fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaBalance, QuotaProvider, QuotaSnapshot, QuotaWindow } from "./types.ts";

const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const CODEX_PROVIDER_IDS = new Set(["openai-codex", "codex"]);

/** One rate-limit window; `reset_at` is epoch seconds, `limit_window_seconds` its length. */
interface CodexWindow {
	used_percent?: number | string;
	reset_at?: number;
	limit_window_seconds?: number;
}
interface CodexUsageResponse {
	plan_type?: string;
	rate_limit?: {
		primary_window?: CodexWindow;
		secondary_window?: CodexWindow;
	};
	credits?: { balance?: number | string };
}

/** Window label by length: the session window is 5h, the weekly one 7d. */
function codexWindowLabel(limitWindowSeconds: number | undefined): string | undefined {
	if (limitWindowSeconds === undefined) return undefined;
	const minutes = Math.round(limitWindowSeconds / 60);
	if (minutes < 60) return `${minutes}m`;
	if (minutes % 1440 === 0) return `${Math.round(minutes / 1440)}d`;
	return `${Math.round(minutes / 60)}h`;
}

/** One window as a quota item; undefined when used percent or length is missing. */
function codexWindow(window: CodexWindow | undefined): QuotaWindow | undefined {
	if (!window) return undefined;
	const used = Number(window.used_percent);
	if (!Number.isFinite(used) || used < 0) return undefined;
	const durationMs =
		typeof window.limit_window_seconds === "number" &&
		Number.isFinite(window.limit_window_seconds) &&
		window.limit_window_seconds > 0
			? window.limit_window_seconds * 1000
			: undefined;
	const label = durationMs !== undefined ? codexWindowLabel(window.limit_window_seconds) : undefined;
	if (label === undefined) return undefined;
	return {
		type: "window",
		resource: "tokens",
		label,
		usedPercent: clampPercent(used),
		resetAt: typeof window.reset_at === "number" && Number.isFinite(window.reset_at) ? window.reset_at * 1000 : undefined,
		durationMs,
	};
}

/**
 * Credits balance in USD; undefined when the account reports no credits. A
 * reported zero is hidden on purpose: Plus accounts without a credits
 * balance always report one, and a permanent `$0.00` row would be noise.
 */
function codexCredits(body: CodexUsageResponse): QuotaBalance | undefined {
	const balance = Number(body?.credits?.balance);
	if (!Number.isFinite(balance) || balance <= 0) return undefined;
	return { type: "balance", symbol: "$", total: balance, granted: 0, label: "credits" };
}

/**
 * Fetch Codex plan usage with the OAuth access token. The account id pi
 * stores with the credential rides along as ChatGPT-Account-Id, as the
 * endpoint wants it when present; windows keep response order (session
 * first, weekly second) regardless of reset times.
 */
export async function fetchCodexUsage(accessToken: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const headers: Record<string, string> = { Accept: "application/json" };
	if (opts.accountId) headers["ChatGPT-Account-Id"] = opts.accountId;
	const body = (await fetchJson(CODEX_USAGE_URL, accessToken, opts, headers)) as CodexUsageResponse;
	const windows = [codexWindow(body?.rate_limit?.primary_window), codexWindow(body?.rate_limit?.secondary_window)].filter(
		(window): window is QuotaWindow => window !== undefined,
	);
	if (windows.length === 0) throw new Error("Codex usage response had no usage windows");
	const credits = codexCredits(body);
	return {
		kind: "codex",
		fetchedAt: (opts.now ?? Date.now)(),
		items: credits ? [...windows, credits] : windows,
		planLevel: typeof body?.plan_type === "string" ? body.plan_type : undefined,
	};
}

export const codexProvider: QuotaProvider = {
	kind: "codex",
	planLabel: "coding plan",
	matches(providerId, baseUrl) {
		if (providerId && CODEX_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be chatgpt.com (or a subdomain) with a /codex path — the
		// subscription API surface, not api.openai.com (API-key pay as you go).
		const parts = urlParts(baseUrl);
		if (!parts) return false;
		return hostMatchesApex(parts.host, ["chatgpt.com"]) && parts.path.includes("codex");
	},
	requiresOAuthToken: true,
	fetchQuota: fetchCodexUsage,
};
