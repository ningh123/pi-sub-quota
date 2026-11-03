/**
 * MiniMax coding plans (Token Plan): `GET <api>/v1/token_plan/remains`
 * reports the subscription title plus per-model quota windows as remaining
 * percentages. The "general" lane is the coding quota: a rolling interval
 * (the 5-hour window) and a weekly one, both with epoch-millisecond bounds.
 * Works with the coding-plan API token pi stores for minimax / minimax-cn.
 * Endpoint details follow CodexBar's documented API.
 */

import { clampPercent, fetchJson, hostMatchesApex, urlParts } from "./http.ts";
import type { FetchOptions, QuotaProvider, QuotaSnapshot, QuotaWindow } from "./types.ts";

/** Region endpoints for the token-plan usage API; CodexBar tries them in this order per region. */
const MINIMAX_REMAINS_URLS = {
	global: "https://api.minimax.io/v1/token_plan/remains",
	cn: "https://api.minimaxi.com/v1/token_plan/remains",
} as const;
const MINIMAX_PROVIDER_IDS = new Set(["minimax", "minimax-cn"]);

/** One model lane of the token-plan response; values are string-encoded. */
interface MiniMaxModelRemains {
	model_name?: string;
	current_interval_used_percent?: string | number;
	current_interval_remaining_percent?: string | number;
	start_time?: number;
	end_time?: number;
	current_weekly_used_percent?: string | number;
	current_weekly_remaining_percent?: string | number;
	weekly_start_time?: number;
	weekly_end_time?: number;
}
interface MiniMaxRemainsResponse {
	base_resp?: { status_code?: number; status_msg?: string };
	data?: {
		current_subscribe_title?: string;
		points_balance?: string | number;
		model_remains?: MiniMaxModelRemains[];
	};
}

/** Region for a provider id or custom base URL; pi's minimax-cn runs on the mainland API host. */
function minimaxRegion(providerId: string | undefined, baseUrl: string | undefined): "cn" | "global" {
	if (providerId?.toLowerCase().endsWith("-cn")) return "cn";
	const host = urlParts(baseUrl)?.host;
	if (hostMatchesApex(host, ["minimaxi.com", "minimax.cn"])) return "cn";
	return "global";
}

/**
 * Used percentage for one window: the API prefers used percentages and only
 * guarantees remaining ones, so used falls back to 100 − remaining.
 */
function minimaxUsedPercent(entry: MiniMaxModelRemains, prefix: "current_interval" | "current_weekly"): number | undefined {
	const usedKey = `${prefix}_used_percent` as const;
	const remainingKey = `${prefix}_remaining_percent` as const;
	const used = Number(entry[usedKey]);
	if (Number.isFinite(used) && used >= 0) return clampPercent(used);
	const remaining = Number(entry[remainingKey]);
	if (Number.isFinite(remaining) && remaining >= 0) return clampPercent(100 - remaining);
	return undefined;
}

/**
 * One lane window with a fixed duration (the rolling interval is 5 hours,
 * the weekly one 7 days); undefined when the response omits its percent.
 */
function minimaxWindow(
	entry: MiniMaxModelRemains,
	prefix: "current_interval" | "current_weekly",
	label: string,
	durationMs: number,
	resetKey: "end_time" | "weekly_end_time",
): QuotaWindow | undefined {
	const usedPercent = minimaxUsedPercent(entry, prefix);
	if (usedPercent === undefined) return undefined;
	const resetAt = entry[resetKey];
	return {
		type: "window",
		resource: "tokens",
		label,
		usedPercent,
		resetAt: typeof resetAt === "number" && Number.isFinite(resetAt) ? resetAt : undefined,
		durationMs,
	};
}

/**
 * Fetch MiniMax token-plan usage: the "general" lane's 5-hour and weekly
 * windows, plus the subscription title. The points balance stays out — it
 * is a point count, not money, and balance items are currency-shaped.
 * MiniMax reports failures inside a HTTP-200 body (`base_resp`), so a
 * non-zero status code fails the fetch with the API's own message.
 */
export async function fetchMiniMaxQuota(apiKey: string, opts: FetchOptions = {}): Promise<QuotaSnapshot> {
	const url = MINIMAX_REMAINS_URLS[minimaxRegion(opts.providerId, opts.baseUrl)];
	const body = (await fetchJson(url, apiKey, opts)) as MiniMaxRemainsResponse;
	const status = body?.base_resp?.status_code;
	if (typeof status === "number" && status !== 0) {
		const reason = typeof body?.base_resp?.status_msg === "string" ? `: ${body.base_resp.status_msg}` : "";
		throw new Error(`MiniMax API error ${status}${reason}`);
	}
	const data = body?.data;
	const lanes = Array.isArray(data?.model_remains) ? data.model_remains : [];
	// The coding quota reports as "general"; other lanes (video, speech) are
	// not what a coding plan burns in pi, and a missing name is not a match.
	const lane = lanes.find((candidate) => candidate?.model_name?.toLowerCase() === "general");
	const windows = lane
		? [
				minimaxWindow(lane, "current_interval", "5h", 5 * 3_600_000, "end_time"),
				minimaxWindow(lane, "current_weekly", "7d", 7 * 24 * 3_600_000, "weekly_end_time"),
			].filter((window): window is QuotaWindow => window !== undefined)
		: [];
	if (windows.length === 0) throw new Error("MiniMax remains response had no usage windows");
	const planLevel = typeof data?.current_subscribe_title === "string" ? data.current_subscribe_title : undefined;
	return {
		kind: "minimax",
		fetchedAt: (opts.now ?? Date.now)(),
		items: windows,
		planLevel,
	};
}

export const minimaxProvider: QuotaProvider = {
	kind: "minimax",
	planLabel: "coding plan",
	matches(providerId, baseUrl) {
		if (providerId && MINIMAX_PROVIDER_IDS.has(providerId.toLowerCase())) return true;
		// Host must be minimax.io / minimaxi.com / minimax.cn (or a subdomain).
		// Substring matching would also catch hosts like minimax.company.com.
		return hostMatchesApex(urlParts(baseUrl)?.host, ["minimax.io", "minimaxi.com", "minimax.cn"]);
	},
	fetchQuota: fetchMiniMaxQuota,
};
