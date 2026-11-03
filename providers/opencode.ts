/**
 * OpenCode Go subscriptions: `GET opencode.ai/zen/go/v1/usage` reports the
 * rolling five-hour window and the weekly (and, when the plan has one,
 * monthly) quota windows as percentages in 0-100 units, with resets as
 * seconds from now. Works with the API key pi stores for opencode-go —
 * the Go models pi runs under opencode.ai/inference/go. The pay-as-you-go
 * `opencode` provider burns prepaid balance instead, which OpenCode does
 * not expose to API keys, so it is deliberately not matched: its rows
 * would only ever be errors. Endpoint details follow CodexBar's documented
 * API.
 */

import { clampPercent, fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaProvider, QuotaSnapshot, QuotaWindow } from "./types.ts";

const OPENCODE_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const OPENCODE_GO_PROVIDER_IDS = new Set(["opencode-go"]);

/** One quota window: a percentage in 0-100 units and a seconds-from-now reset. */
interface OpenCodeWindow {
	usagePercent?: number | string;
	usedPercent?: number | string;
	percent?: number | string;
	usage_percent?: number | string;
	resetInSec?: number | string;
	reset_in_sec?: number | string;
}
type OpenCodeUsage = Record<string, OpenCodeWindow | undefined>;
interface OpenCodeResponse {
	usage?: OpenCodeUsage;
	[key: string]: unknown;
}

/** The API's window keys, with the aliases the endpoint families have used. */
const WINDOW_SOURCES: { keys: string[]; label: string; durationMs: number }[] = [
	{
		keys: ["rollingUsage", "rolling", "rolling_usage", "rollingWindow", "rolling_window"],
		label: "5h",
		durationMs: 5 * 3_600_000,
	},
	{
		keys: ["weeklyUsage", "weekly", "weekly_usage", "weeklyWindow", "weekly_window"],
		label: "7d",
		durationMs: 7 * 24 * 3_600_000,
	},
	{
		keys: ["monthlyUsage", "monthly", "monthly_usage", "monthlyWindow", "monthly_window"],
		label: "30d",
		durationMs: 30 * 24 * 3_600_000,
	},
];

/** The first present window of one source, searched under `usage` then the top level. */
function openCodeWindow(body: OpenCodeResponse, keys: readonly string[]): OpenCodeWindow | undefined {
	const scopes: readonly (Readonly<Record<string, unknown>> | undefined)[] = [body?.usage, body];
	for (const scope of scopes) {
		for (const key of keys) {
			const raw = scope?.[key];
			if (typeof raw === "object" && raw !== null) return raw as OpenCodeWindow;
		}
	}
	return undefined;
}

/**
 * Fetch OpenCode Go usage: the rolling 5-hour window, the weekly one, and
 * the monthly quota when the plan reports it (shortest first). Percentages
 * arrive in 0-100 units; resets count seconds from the fetch instant.
 */
export async function fetchOpenCodeUsage(apiKey: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const body = (await fetchJson(OPENCODE_USAGE_URL, apiKey, opts, { Accept: "application/json" })) as OpenCodeResponse;
	const now = (opts.now ?? Date.now)();
	const windows: QuotaWindow[] = [];
	for (const { keys, label, durationMs } of WINDOW_SOURCES) {
		const source = openCodeWindow(body, keys);
		if (source === undefined) continue;
		const percent = Number(source.usagePercent ?? source.usedPercent ?? source.percent ?? source.usage_percent);
		if (!Number.isFinite(percent) || percent < 0) continue;
		const resetInSec = Number(source.resetInSec ?? source.reset_in_sec);
		windows.push({
			type: "window",
			resource: "tokens",
			label,
			usedPercent: clampPercent(percent),
			resetAt: Number.isFinite(resetInSec) && resetInSec >= 0 ? now + resetInSec * 1000 : undefined,
			durationMs,
		});
	}
	if (windows.length === 0) throw new Error("OpenCode usage response had no usage windows");
	return { kind: "opencode-go", fetchedAt: now, items: windows };
}

export const openCodeProvider: QuotaProvider = {
	kind: "opencode-go",
	planLabel: "coding plan",
	matches(providerId, baseUrl) {
		if (providerId && OPENCODE_GO_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be opencode.ai (or a subdomain) and the path must carry the
		// Go segment (/inference/go/...). The plain inference path without it is
		// the pay-as-you-go balance surface, and "google" must not read as go.
		const parts = urlParts(baseUrl);
		if (!parts) return false;
		return hostMatchesApex(parts.host, ["opencode.ai"]) && parts.path.split("/").includes("go");
	},
	fetchQuota: fetchOpenCodeUsage,
};
