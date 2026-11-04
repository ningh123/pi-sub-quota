/**
 * Timeout reporting of the shared HTTP layer: an aborted request must surface
 * as a readable timeout message, and non-abort failures pass through unchanged.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchJson } from "../providers/http.ts";

/** A fetch that fails exactly the way an aborted request does. */
function abortingFetch(): typeof fetch {
	const error = new DOMException("This operation was aborted", "AbortError");
	return (async () => {
		throw error;
	}) as typeof fetch;
}

describe("fetchJson timeouts", () => {
	it("reports an aborted request as a readable timeout", async () => {
		await assert.rejects(
			fetchJson("https://quota.example/api", "key", { fetchImpl: abortingFetch(), timeoutMs: 8000 }),
			/request timed out after 8s/,
		);
	});

	it("formats fractional timeouts without trailing zeros", async () => {
		await assert.rejects(
			fetchJson("https://quota.example/api", "key", { fetchImpl: abortingFetch(), timeoutMs: 1500 }),
			/request timed out after 1.5s/,
		);
	});

	it("passes non-abort failures through unchanged", async () => {
		const failure = new Error("socket hang up");
		const fetchImpl = (async () => {
			throw failure;
		}) as unknown as typeof fetch;
		await assert.rejects(
			fetchJson("https://quota.example/api", "key", { fetchImpl, timeoutMs: 8000 }),
			(error: unknown) => error === failure,
		);
	});
});
