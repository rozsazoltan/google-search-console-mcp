import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getGscService } from "../auth.js";
import { siteNotFoundError, toApiError } from "../errors.js";
import { text } from "../result.js";

type Inspection = Record<string, any>;

// The inspection API has a tight per-property quota, so batches trickle instead
// of firing everything at once.
const BATCH_CONCURRENCY = 10;

// GSC returns full ISO timestamps; the minute is the useful part for a human or
// a model, the seconds are noise. Non-dates are passed through untouched.
function formatTime(value: string | null | undefined, withTime: boolean): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const iso = date.toISOString();
  return withTime ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

/** Shape richResultsResult into a reportable summary, shared by both inspection tools. */
export function richResultsSummary(inspection: Inspection): Record<string, unknown> | null {
  const rich = inspection.richResultsResult;
  if (!rich) return null;
  // richResultsResult nests types -> items -> issues. Flattened to one list, a
  // model can read it without walking three levels.
  const detected: any[] = rich.detectedItems ?? [];
  return {
    verdict: rich.verdict ?? "UNKNOWN",
    detected_types: detected.map((item) => item.richResultType ?? "Unknown"),
    issues: detected.flatMap((type) =>
      (type.items ?? []).flatMap((item: any) =>
        (item.issues ?? []).map((issue: any) => ({
          type: type.richResultType ?? "Unknown",
          item: item.name,
          severity: issue.severity,
          message: issue.issueMessage,
        })),
      ),
    ),
  };
}

async function inspectOne(
  service: Awaited<ReturnType<typeof getGscService>>,
  siteUrl: string,
  pageUrl: string,
): Promise<Inspection | null> {
  const { data } = await service.urlInspection.index.inspect({
    requestBody: { inspectionUrl: pageUrl, siteUrl },
  });
  // An uninspected URL answers with no inspectionResult rather than an error.
  return (data as { inspectionResult?: Inspection }).inspectionResult ?? null;
}

// A fixed pool instead of Promise.all: results stay in input order, and the API
// never sees more than `limit` requests at once.
async function mapWithLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function parseUrlList(urls: string): string[] {
  return urls
    .split("\n")
    .map((url) => url.trim())
    .filter(Boolean);
}

export function registerInspectionTools(server: McpServer): void {
  server.registerTool(
    "inspect_url_enhanced",
    {
      title: "Inspect URL",
      description:
        "Enhanced URL inspection to check indexing status and rich results in Google.",
      inputSchema: {
        site_url: z
          .string()
          .describe("Exact GSC property URL from list_properties (e.g. https://example.com/ or sc-domain:example.com)"),
        page_url: z.string().describe("The specific URL to inspect"),
      },
    },
    async ({ site_url, page_url }) => {
      try {
        const service = await getGscService();
        const inspection = await inspectOne(service, site_url, page_url);
        if (!inspection) return text(`No inspection data found for ${page_url}.`);

        const indexStatus = (inspection.indexStatusResult ?? {}) as Record<string, any>;
        return text(
          JSON.stringify({
            page_url,
            site_url,
            inspection_result_link: inspection.inspectionResultLink,
            verdict: indexStatus.verdict ?? "UNKNOWN",
            coverage_state: indexStatus.coverageState,
            last_crawled: formatTime(indexStatus.lastCrawlTime, true),
            page_fetch_state: indexStatus.pageFetchState,
            robots_txt_state: indexStatus.robotsTxtState,
            indexing_state: indexStatus.indexingState,
            google_canonical: indexStatus.googleCanonical,
            user_canonical: indexStatus.userCanonical,
            crawled_as: indexStatus.crawledAs,
            referring_urls: (indexStatus.referringUrls ?? []).slice(0, 5),
            rich_results: richResultsSummary(inspection),
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error inspecting URL: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "batch_url_inspection",
    {
      title: "Batch URL inspection",
      description: "Inspect up to 10 URLs in one call. URLs are inspected concurrently.",
      inputSchema: {
        site_url: z.string().describe("Exact GSC property URL from list_properties"),
        urls: z.string().describe("List of URLs to inspect, one per line (max 10)"),
      },
    },
    async ({ site_url, urls }) => {
      try {
        const service = await getGscService();
        const urlList = parseUrlList(urls);
        if (urlList.length === 0) return text("No URLs provided for inspection.");
        if (urlList.length > 10) {
          return text(
            `Too many URLs provided (${urlList.length}). Please limit to 10 URLs per batch to avoid API quota issues.`,
          );
        }

        const results = await mapWithLimit(urlList, BATCH_CONCURRENCY, async (pageUrl) => {
          try {
            const inspection = await inspectOne(service, site_url, pageUrl);
            if (!inspection) return { url: pageUrl, error: "No inspection data found" };
            const indexStatus = (inspection.indexStatusResult ?? {}) as Record<string, any>;
            return {
              url: pageUrl,
              index_verdict: indexStatus.verdict ?? "UNKNOWN",
              coverage_state: indexStatus.coverageState ?? "Unknown",
              last_crawled: formatTime(indexStatus.lastCrawlTime, false) ?? "Never",
              rich_results: richResultsSummary(inspection),
            };
          } catch (error) {
            return { url: pageUrl, error: (error as Error).message };
          }
        });

        return text(JSON.stringify({ site_url, count: results.length, results }));
      } catch (error) {
        return text(`Error performing batch inspection: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "check_indexing_issues",
    {
      title: "Check indexing issues",
      description: "Check for specific indexing issues across multiple URLs (max 10).",
      inputSchema: {
        site_url: z.string().describe("Exact GSC property URL from list_properties"),
        urls: z.string().describe("List of URLs to check, one per line (max 10)"),
      },
    },
    async ({ site_url, urls }) => {
      try {
        const service = await getGscService();
        const urlList = parseUrlList(urls);
        if (urlList.length === 0) return text("No URLs provided for inspection.");
        if (urlList.length > 10) {
          return text(
            `Too many URLs provided (${urlList.length}). Please limit to 10 URLs per batch to avoid API quota issues.`,
          );
        }

        const perUrl = await mapWithLimit(urlList, BATCH_CONCURRENCY, async (pageUrl) => {
          const row: Record<string, string | null> = {
            not_indexed: null,
            canonical_issues: null,
            robots_blocked: null,
            fetch_issues: null,
            indexed: null,
          };
          try {
            const inspection = await inspectOne(service, site_url, pageUrl);
            if (!inspection) {
              row.not_indexed = `${pageUrl} - No inspection data found`;
              return row;
            }
            const indexStatus = (inspection.indexStatusResult ?? {}) as Record<string, any>;
            const verdict = indexStatus.verdict ?? "UNKNOWN";
            const coverage = indexStatus.coverageState ?? "Unknown";

            // GSC says the same thing two ways: a failing verdict, or a PASS with a
            // coverage string like "Crawled - currently not indexed".
            if (verdict !== "PASS" || coverage.toLowerCase().includes("not indexed") || coverage.toLowerCase().includes("excluded")) {
              row.not_indexed = `${pageUrl} - ${coverage}`;
            } else {
              row.indexed = pageUrl;
            }

            // Google picking a different canonical is the classic silent
            // de-indexing cause, so it gets its own bucket.
            const googleCanonical = indexStatus.googleCanonical ?? "";
            const userCanonical = indexStatus.userCanonical ?? "";
            if (googleCanonical && userCanonical && googleCanonical !== userCanonical) {
              row.canonical_issues = `${pageUrl} - Google chose: ${googleCanonical} instead of user-declared: ${userCanonical}`;
            }
            if (indexStatus.robotsTxtState === "BLOCKED") row.robots_blocked = pageUrl;
            // Anything but a clean fetch is worth surfacing, including SOFT_404.
            if ((indexStatus.pageFetchState ?? "") !== "SUCCESSFUL") {
              row.fetch_issues = `${pageUrl} - ${indexStatus.pageFetchState}`;
            }
          } catch (error) {
            row.not_indexed = `${pageUrl} - Error: ${(error as Error).message}`;
          }
          return row;
        });

        const buckets: Record<string, string[]> = {
          not_indexed: [],
          canonical_issues: [],
          robots_blocked: [],
          fetch_issues: [],
          indexed: [],
        };
        // One URL can land in several buckets (not indexed *and* canonical issue),
        // so every non-null cell is pushed rather than the first match.
        for (const row of perUrl) {
          for (const [category, value] of Object.entries(row)) {
            if (value !== null) buckets[category]!.push(value);
          }
        }

        return text(
          JSON.stringify({
            site_url,
            summary: {
              total_checked: urlList.length,
              indexed: buckets.indexed!.length,
              not_indexed: buckets.not_indexed!.length,
              canonical_issues: buckets.canonical_issues!.length,
              robots_blocked: buckets.robots_blocked!.length,
              fetch_issues: buckets.fetch_issues!.length,
            },
            issues: {
              not_indexed: buckets.not_indexed,
              canonical_issues: buckets.canonical_issues,
              robots_blocked: buckets.robots_blocked,
              fetch_issues: buckets.fetch_issues,
            },
            indexed_urls: buckets.indexed,
          }),
        );
      } catch (error) {
        return text(`Error checking indexing issues: ${(error as Error).message}`);
      }
    },
  );
}
