/**
 * Anthropic Claude subscription plans (Pro / Max): `GET
 * api.anthropic.com/api/oauth/usage` reports the five-hour session window
 * and the seven-day weekly window as utilization percentages. The endpoint
 * only accepts the OAuth access token pi stores for a Claude subscription
 * login (`/login anthropic`) — an API-key entry can never query it, so the
 * provider is registered with requiresOAuthToken. Endpoint details follow
 * CodexBar's documented API.
 */

import { clampPercent, fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaProvider, QuotaSnapshot, QuotaWindow } from "./types.ts";

const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
/** The OAuth usage endpoint currently requires this beta header. */
const ANTHROPIC_BETA = "oauth-2025-04-20";
const ANTHROPIC_PROVIDER_IDS = new Set(["anthropic", "claude"]);

interface AnthropicUsageWindow {
	utilization?: number | string;
	resets_at?: string;
}
interface AnthropicUsageResponse {
	five_hour?: AnthropicUsageWindow;
	seven_day?: AnthropicUsageWindow;
}

/** One window as a quota item; undefined when its utilization is missing or invalid. */
function anthropicWindow(window: AnthropicUsageWindow | undefined, label: string, durationMs: number): QuotaWindow | undefined {
	if (!window) return undefined;
	const utilization = Number(window.utilization);
	if (!Number.isFinite(utilization) || utilization < 0) return undefined;
	const resetMs = typeof window.resets_at === "string" ? Date.parse(window.resets_at) : Number.NaN;
	return {
		type: "window",
		resource: "tokens",
		label,
		usedPercent: clampPercent(utilization),
		resetAt: Number.isFinite(resetMs) ? resetMs : undefined,
		durationMs,
	};
}

/**
 * Fetch Claude subscription usage with the OAuth access token. The optional
 * `cedar_ember=1` query asks for reset-credit inventory some accounts
 * reject (HTTP 400/403); one retry without it keeps the basic windows.
 */
export async function fetchAnthropicUsage(accessToken: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const headers = { Accept: "application/json", "anthropic-beta": ANTHROPIC_BETA };
	let body: AnthropicUsageResponse;
	try {
		body = (await fetchJson(`${ANTHROPIC_USAGE_URL}?cedar_ember=1`, accessToken, opts, headers)) as AnthropicUsageResponse;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (!/^HTTP (400|403) /.test(message)) throw error;
		body = (await fetchJson(ANTHROPIC_USAGE_URL, accessToken, opts, headers)) as AnthropicUsageResponse;
	}
	const windows = [
		anthropicWindow(body?.five_hour, "5h", 5 * 3_600_000),
		anthropicWindow(body?.seven_day, "7d", 7 * 24 * 3_600_000),
	].filter((window): window is QuotaWindow => window !== undefined);
	if (windows.length === 0) throw new Error("Anthropic usage response had no usage windows");
	return {
		kind: "anthropic",
		fetchedAt: (opts.now ?? Date.now)(),
		items: windows,
	};
}

export const anthropicProvider: QuotaProvider = {
	kind: "anthropic",
	planLabel: "coding plan",
	matches(providerId, baseUrl) {
		if (providerId && ANTHROPIC_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be anthropic.com (or a subdomain); the usage endpoint only
		// accepts subscription OAuth tokens, which key-based custom providers
		// cannot supply — the credential gate filters those out before fetching.
		return hostMatchesApex(urlParts(baseUrl)?.host, ["anthropic.com"]);
	},
	requiresOAuthToken: true,
	fetchQuota: fetchAnthropicUsage,
};
