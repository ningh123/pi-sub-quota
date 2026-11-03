import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	anthropicProvider,
	codexProvider,
	configuredQuotaProviders,
	deepseekProvider,
	detectProvider,
	kimiProvider,
	minimaxProvider,
	moonshotProvider,
	openCodeProvider,
	openrouterProvider,
	zaiProvider,
} from "../providers/index.ts";

describe("detectProvider", () => {
	it("maps known provider ids to their provider", () => {
		assert.equal(detectProvider("zai-coding-cn"), zaiProvider);
		assert.equal(detectProvider("ZAI-Coding-CN"), zaiProvider);
		assert.equal(detectProvider("glm-coding-cn"), zaiProvider);
		assert.equal(detectProvider("kimi-coding"), kimiProvider);
		assert.equal(detectProvider("DeepSeek"), deepseekProvider);
	});

	it("falls back to the baseUrl for custom providers on the real hosts", () => {
		assert.equal(detectProvider("my-proxy", "https://open.bigmodel.cn/api/coding/paas/v4"), zaiProvider);
		assert.equal(detectProvider("my-proxy", "https://api.z.ai/api/coding/paas/v4"), zaiProvider);
		assert.equal(detectProvider("my-proxy", "https://api.kimi.com/coding/v1"), kimiProvider);
		assert.equal(detectProvider("my-proxy", "https://api.kimi.ai/coding/v1"), kimiProvider);
		assert.equal(detectProvider("my-proxy", "https://api.deepseek.com"), deepseekProvider);
		assert.equal(detectProvider("my-proxy", "https://api.moonshot.cn/v1"), moonshotProvider);
		assert.equal(detectProvider("my-proxy", "https://api.minimax.io/anthropic"), minimaxProvider);
		assert.equal(detectProvider("my-proxy", "https://api.anthropic.com"), anthropicProvider);
		assert.equal(detectProvider("my-proxy", "https://chatgpt.com/backend-api/codex/responses"), codexProvider);
		assert.equal(detectProvider("my-proxy", "https://openrouter.ai/api/v1"), openrouterProvider);
		assert.equal(detectProvider("my-proxy", "https://opencode.ai/inference/go/openai/v1"), openCodeProvider);
	});

	it("matches subdomains of the known hosts", () => {
		assert.equal(detectProvider("my-proxy", "https://cn.bigmodel.cn/api/paas/v4"), zaiProvider);
		assert.equal(detectProvider("my-proxy", "https://regional.api.kimi.ai/coding/v1"), kimiProvider);
	});

	it("rejects lookalike hosts that merely embed a known domain", () => {
		// Substring matching here would pair a credential with an unrelated host.
		assert.equal(detectProvider("corp-proxy", "https://kimi.company.com/coding/v1"), undefined);
		assert.equal(detectProvider("corp-proxy", "https://kimi.com.example.org/coding/v1"), undefined);
		assert.equal(detectProvider("corp-proxy", "https://bigmodel.cn.example.org/api/coding/paas/v4"), undefined);
		assert.equal(detectProvider("corp-proxy", "https://evil-z.ai.community/coding/v1"), undefined);
		assert.equal(detectProvider("corp-proxy", "https://deepseek.company.com/v1"), undefined);
	});

	it("does not match a plain z.ai or kimi.com URL without a coding path", () => {
		assert.equal(detectProvider("my-proxy", "https://api.z.ai/api/paas/v4"), undefined);
		assert.equal(detectProvider("my-proxy", "https://api.kimi.com/v1"), undefined);
	});

	it("resolves the provider id before the base URL and returns undefined for unrelated input", () => {
		// The id names kimi; a bigmodel.cn proxy URL must not claim the model for zai.
		assert.equal(detectProvider("kimi-coding", "https://open.bigmodel.cn/api/coding/paas/v4"), kimiProvider);
		// The pay-as-you-go opencode id stays out: its balance is not
		// key-readable, so it must not map to the Go usage provider.
		assert.equal(detectProvider("opencode"), undefined);
		assert.equal(detectProvider("opencode", "https://opencode.ai/zen/v1"), undefined);
		assert.equal(detectProvider("openai"), undefined);
		assert.equal(detectProvider(undefined), undefined);
		assert.equal(detectProvider("my-proxy", "not a url"), undefined);
		// A known coding-plan base URL matches even without a provider id.
		assert.equal(detectProvider(undefined, "https://open.bigmodel.cn/api/coding/paas/v4"), zaiProvider);
	});
});

describe("configuredQuotaProviders", () => {
	it("maps auth.json provider ids to providers, one per kind", () => {
		const configured = configuredQuotaProviders({
			"zai-coding-cn": { type: "api_key", key: "zai" },
			"glm-coding": { type: "api_key", key: "glm" },
			anthropic: { type: "oauth", access: "a" },
			"kimi-coding": { type: "oauth", access: "k" },
			"moonshotai-cn": { type: "api_key", key: "m" },
			minimax: { type: "api_key", key: "mm" },
			"openai-codex": { type: "oauth", access: "c", account_id: "acc" },
			openrouter: { type: "api_key", key: "or" },
			"opencode-go": { type: "api_key", key: "oc" },
		});
		assert.deepEqual(configured, [
			{ provider: zaiProvider, providerId: "zai-coding-cn" },
			{ provider: anthropicProvider, providerId: "anthropic" },
			{ provider: kimiProvider, providerId: "kimi-coding" },
			{ provider: moonshotProvider, providerId: "moonshotai-cn" },
			{ provider: minimaxProvider, providerId: "minimax" },
			{ provider: codexProvider, providerId: "openai-codex" },
			{ provider: openrouterProvider, providerId: "openrouter" },
			{ provider: openCodeProvider, providerId: "opencode-go" },
		]);
	});

	it("skips OAuth-only providers whose entry is an API key — their usage API would reject it", () => {
		const configured = configuredQuotaProviders({
			anthropic: { type: "api_key", key: "x" },
			"openai-codex": { type: "api_key", key: "y" },
			deepseek: { type: "api_key", key: "d" },
		});
		assert.deepEqual(configured, [{ provider: deepseekProvider, providerId: "deepseek" }]);
	});

	it("returns empty without auth.json configuration", () => {
		assert.deepEqual(configuredQuotaProviders(undefined), []);
	});
});
