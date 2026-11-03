/**
 * Provider registry: everything generic lives here and is data-driven from
 * the registered providers — detection, credential resolution, discovery —
 * so no call site needs per-provider branches.
 */

import { anthropicProvider } from "./anthropic.ts";
import { codexProvider } from "./codex.ts";
import { deepseekProvider } from "./deepseek.ts";
import { kimiProvider } from "./kimi.ts";
import { minimaxProvider } from "./minimax.ts";
import { moonshotProvider } from "./moonshot.ts";
import { openCodeProvider } from "./opencode.ts";
import { openrouterProvider } from "./openrouter.ts";
import type { ProviderKind, QuotaProvider } from "./types.ts";
import { zaiProvider } from "./zai.ts";

/** All registered quota providers; detection order follows this list. */
export const PROVIDERS: readonly QuotaProvider[] = [
	zaiProvider,
	kimiProvider,
	deepseekProvider,
	moonshotProvider,
	minimaxProvider,
	anthropicProvider,
	codexProvider,
	openCodeProvider,
	openrouterProvider,
];

export const PROVIDER_KINDS: readonly ProviderKind[] = PROVIDERS.map((provider) => provider.kind);

/**
 * The provider a pi model belongs to: provider id first, then base URL. The
 * id pass runs before any baseUrl pass so a known id is never claimed by a
 * different provider's URL match (e.g. a kimi-coding model that happens to
 * sit behind a bigmodel.cn proxy URL).
 */
export function detectProvider(providerId: string | undefined, baseUrl?: string): QuotaProvider | undefined {
	const byId = PROVIDERS.find((provider) => provider.matches(providerId, undefined));
	return byId ?? PROVIDERS.find((provider) => provider.matches(undefined, baseUrl));
}

/** One quota provider configured on this machine. */
export interface ConfiguredQuotaProvider {
	provider: QuotaProvider;
	/** pi provider id whose auth.json entry holds the credential. */
	providerId: string;
}

/**
 * Discover every quota provider configured on this machine: auth.json
 * entries whose provider id maps to a registered provider. One per kind.
 * Credentials come exclusively from pi's auth.json — the same credential pi
 * itself runs the provider with — so a matched provider always has its key.
 * Providers whose usage API only accepts an OAuth token (Claude and Codex
 * subscriptions) additionally need an `access` entry; an API-key entry for
 * them is skipped, because the usage endpoint would reject it by design.
 */
export function configuredQuotaProviders(authFile: Record<string, unknown> | undefined): ConfiguredQuotaProvider[] {
	const found = new Map<ProviderKind, ConfiguredQuotaProvider>();
	if (authFile && typeof authFile === "object") {
		for (const [providerId, entry] of Object.entries(authFile)) {
			const provider = detectProvider(providerId);
			if (!provider || found.has(provider.kind)) continue;
			if (provider.requiresOAuthToken && typeof (entry as { access?: unknown })?.access !== "string") continue;
			found.set(provider.kind, { provider, providerId });
		}
	}
	return [...found.values()];
}
