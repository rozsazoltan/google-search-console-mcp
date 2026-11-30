import assert from "node:assert/strict";
import { test } from "node:test";

process.env.GSC_SKIP_OAUTH = "true";
process.env.GSC_CONFIG_DIR = process.env.TEMP + "/gsc-test-config";

const { extractAuthCode } = await import("../dist/auth.js");
const { siteNotFoundError, siteMutationError, toApiError } = await import("../dist/errors.js");
const { richResultsSummary } = await import("../dist/tools/inspection.js");

test("extractAuthCode accepts a bare code", () => {
  assert.equal(extractAuthCode("  4/abc-def  "), "4/abc-def");
});

test("extractAuthCode pulls the code out of a pasted redirect URL", () => {
  assert.equal(
    extractAuthCode("http://localhost/?code=4%2Fabc-def&scope=https://www.googleapis.com/auth/webmasters"),
    "4/abc-def",
  );
});

test("extractAuthCode rejects an error redirect", () => {
  assert.throws(() => extractAuthCode("http://localhost/?error=access_denied"), /access_denied/);
});

test("siteNotFoundError explains sc-domain properties", () => {
  const message = siteNotFoundError("sc-domain:example.com");
  assert.match(message, /not found \(404\)/);
  assert.match(message, /Users and permissions/);
});

test("siteMutationError maps 409 on add", () => {
  const error = { response: { status: 409, data: { error: { message: "exists" } } } };
  assert.equal(siteMutationError(error, "add"), "already added to Search Console.");
});

test("siteMutationError maps 403 quota errors", () => {
  const error = {
    response: { status: 403, data: { error: { message: "quota", errors: [{ reason: "quotaExceeded" }] } } },
  };
  assert.match(siteMutationError(error, "add"), /quota exceeded/);
});

test("toApiError reads a string body", () => {
  const error = { response: { status: 404, data: '{"error":{"message":"Not found"}}' } };
  assert.deepEqual(toApiError(error), { status: 404, message: "Not found", reason: "" });
});

test("richResultsSummary flattens detected item issues", () => {
  const summary = richResultsSummary({
    richResultsResult: {
      verdict: "FAIL",
      detectedItems: [
        {
          richResultType: "Product snippets",
          items: [
            {
              name: "Product",
              issues: [{ severity: "WARNING", issueMessage: "Missing field price" }],
            },
          ],
        },
      ],
    },
  });
  assert.equal(summary.verdict, "FAIL");
  assert.deepEqual(summary.detected_types, ["Product snippets"]);
  assert.deepEqual(summary.issues, [
    { type: "Product snippets", item: "Product", severity: "WARNING", message: "Missing field price" },
  ]);
});

test("richResultsSummary returns null without rich results", () => {
  assert.equal(richResultsSummary({}), null);
});
