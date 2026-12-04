import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getGscService } from "../auth.js";
import { ALLOW_DESTRUCTIVE } from "../config.js";
import { siteNotFoundError, toApiError } from "../errors.js";
import { text } from "../result.js";

const siteUrlParam = z
  .string()
  .describe(
    "Exact GSC property URL from list_properties (e.g. https://example.com/ or sc-domain:example.com)",
  );

function formatDateTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

// contents[] holds one entry per content type (web, image, video, news). Only the
// web entry means indexable pages, so it is the one worth reporting.
function webContentCount(sitemap: Record<string, any>): string | null {
  const web = (sitemap.contents ?? []).find((content: any) => content.type === "web");
  return web?.submitted ?? null;
}

async function listSitemaps(siteUrl: string, sitemapIndex?: string): Promise<string> {
  try {
    const service = await getGscService();
    const { data } = await service.sitemaps.list({
      siteUrl,
      ...(sitemapIndex ? { sitemapIndex } : {}),
    });
    const sitemaps = data.sitemap ?? [];
    if (sitemaps.length === 0) {
      return `No sitemaps found for ${siteUrl}` + (sitemapIndex ? ` in index ${sitemapIndex},` : ".");
    }

    const list = sitemaps.map((sitemap) => {
      const errors = Number(sitemap.errors ?? 0);
      const warnings = Number(sitemap.warnings ?? 0);
      // GSC reports counts, not a verdict, and a warning stops mattering once
      // there are errors, so errors win the label.
      const status = errors > 0 ? "Has errors" : warnings > 0 ? "Has warnings" : "Valid";
      return {
        path: sitemap.path ?? "Unknown",
        last_submitted: formatDateTime(sitemap.lastSubmitted),
        last_downloaded: formatDateTime(sitemap.lastDownloaded),
        type: sitemap.isSitemapsIndex ? "Index" : "Sitemap",
        is_pending: sitemap.isPending ?? false,
        status,
        indexed_urls: webContentCount(sitemap as Record<string, any>),
        errors,
        warnings,
      };
    });

    return JSON.stringify({
      site_url: siteUrl,
      sitemap_index: sitemapIndex ?? null,
      count: list.length,
      pending_count: list.filter((s) => s.is_pending).length,
      sitemaps: list,
    });
  } catch (error) {
    if (toApiError(error).status === 404) return siteNotFoundError(siteUrl);
    return `Error retrieving sitemaps: ${(error as Error).message}`;
  }
}

async function getSitemapDetails(siteUrl: string, sitemapUrl: string): Promise<string> {
  try {
    const service = await getGscService();
    const { data } = await service.sitemaps.get({ siteUrl, feedpath: sitemapUrl });
    const isIndex = data.isSitemapsIndex ?? false;
    const contents = (data.contents ?? []).map((content) => ({
      type: String(content.type ?? "unknown").toUpperCase(),
      submitted: content.submitted ?? 0,
      indexed: content.indexed ?? null,
    }));

    return JSON.stringify({
      sitemap_url: sitemapUrl,
      site_url: siteUrl,
      type: isIndex ? "Index" : "Sitemap",
      status: data.isPending ? "pending" : "processed",
      last_submitted: formatDateTime(data.lastSubmitted),
      last_downloaded: formatDateTime(data.lastDownloaded),
      errors: Number(data.errors ?? 0),
      warnings: Number(data.warnings ?? 0),
      content_breakdown: contents,
      is_index: isIndex,
    });
  } catch (error) {
    return `Error retrieving sitemap details: ${(error as Error).message}`;
  }
}

async function submitSitemap(siteUrl: string, sitemapUrl: string): Promise<string> {
  try {
    const service = await getGscService();
    // submit() answers with an empty 204, so read the sitemap back to report a
    // real submission time. Right after submitting it may 404 while Google
    // queues it, hence the fallback below.
    await service.sitemaps.submit({ siteUrl, feedpath: sitemapUrl });

    try {
      const { data } = await service.sitemaps.get({ siteUrl, feedpath: sitemapUrl });
      const lines = [`Successfully submitted sitemap: ${sitemapUrl}`];
      if (data.lastSubmitted) {
        lines.push(`Submission time: ${formatDateTime(data.lastSubmitted) ?? data.lastSubmitted}`);
      }
      lines.push(`Status: ${data.isPending ?? true ? "Pending processing" : "Processing started"}`);
      lines.push("\nNote: Google may take some time to process the sitemap. Check back later for full details.");
      return lines.join("\n");
    } catch {
      return `Successfully submitted sitemap: ${sitemapUrl}\n\nGoogle will queue it for processing.`;
    }
  } catch (error) {
    return `Error submitting sitemap: ${(error as Error).message}`;
  }
}

async function deleteSitemap(siteUrl: string, sitemapUrl: string): Promise<string> {
  if (!ALLOW_DESTRUCTIVE) {
    return "Safety: delete_sitemap permanently removes a sitemap from GSC. Set GSC_ALLOW_DESTRUCTIVE=true in your environment to enable add/delete tools.";
  }
  try {
    const service = await getGscService();
    // delete() on an unknown sitemap fails with a bare 404 that reads like an
    // error; check first so the message says what actually happened.
    try {
      await service.sitemaps.get({ siteUrl, feedpath: sitemapUrl });
    } catch (error) {
      if (toApiError(error).status === 404) {
        return `Sitemap not found: ${sitemapUrl}. It may have already been deleted or was never submitted.`;
      }
      throw error;
    }
    await service.sitemaps.delete({ siteUrl, feedpath: sitemapUrl });
    return `Successfully deleted sitemap: ${sitemapUrl}\n\nNote: This only removes the sitemap from Search Console. Any URLs already indexed will remain in Google's index.`;
  } catch (error) {
    return `Error deleting sitemap: ${(error as Error).message}`;
  }
}

export function registerSitemapTools(server: McpServer): void {
  server.registerTool(
    "get_sitemaps",
    {
      title: "Get sitemaps",
      description: "List all sitemaps for a specific Search Console property.",
      inputSchema: { site_url: siteUrlParam },
    },
    async ({ site_url }) => text(await listSitemaps(site_url)),
  );

  server.registerTool(
    "list_sitemaps_enhanced",
    {
      title: "List sitemaps (detailed)",
      description: "List sitemaps with submission dates, processing state, errors and warnings.",
      inputSchema: {
        site_url: siteUrlParam,
        sitemap_index: z.string().optional().describe("Optional sitemap index URL to list child sitemaps"),
      },
    },
    async ({ site_url, sitemap_index }) => text(await listSitemaps(site_url, sitemap_index)),
  );

  server.registerTool(
    "get_sitemap_details",
    {
      title: "Get sitemap details",
      description: "Get detailed information about a specific sitemap.",
      inputSchema: {
        site_url: siteUrlParam,
        sitemap_url: z.string().describe("The full URL of the sitemap"),
      },
    },
    async ({ site_url, sitemap_url }) => text(await getSitemapDetails(site_url, sitemap_url)),
  );

  server.registerTool(
    "submit_sitemap",
    {
      title: "Submit sitemap",
      description: "Submit a new sitemap or resubmit an existing one to Google.",
      inputSchema: {
        site_url: siteUrlParam,
        sitemap_url: z.string().describe("The full URL of the sitemap to submit"),
      },
    },
    async ({ site_url, sitemap_url }) => text(await submitSitemap(site_url, sitemap_url)),
  );

  server.registerTool(
    "delete_sitemap",
    {
      title: "Delete sitemap",
      description: "Delete (unsubmit) a sitemap. Requires GSC_ALLOW_DESTRUCTIVE=true.",
      inputSchema: {
        site_url: siteUrlParam,
        sitemap_url: z.string().describe("The full URL of the sitemap to delete"),
      },
    },
    async ({ site_url, sitemap_url }) => text(await deleteSitemap(site_url, sitemap_url)),
  );

  server.registerTool(
    "manage_sitemaps",
    {
      title: "Manage sitemaps",
      description: "All-in-one sitemap tool: list, details, submit or delete.",
      inputSchema: {
        site_url: siteUrlParam,
        action: z.string().describe("One of: list, details, submit, delete"),
        sitemap_url: z.string().optional().describe("Required for details, submit and delete"),
        sitemap_index: z.string().optional().describe("Optional sitemap index URL for list"),
      },
    },
    async ({ site_url, action, sitemap_url, sitemap_index }) => {
      const normalized = action.toLowerCase().trim();
      const valid = ["list", "details", "submit", "delete"];
      if (!valid.includes(normalized)) {
        return text(`Invalid action: ${normalized}. Please use one of: ${valid.join(", ")}`);
      }
      if (normalized !== "list" && !sitemap_url) {
        return text(`The ${normalized} action requires a sitemap_url parameter.`);
      }
      switch (normalized) {
        case "list":
          return text(await listSitemaps(site_url, sitemap_index));
        case "details":
          return text(await getSitemapDetails(site_url, sitemap_url!));
        case "submit":
          return text(await submitSitemap(site_url, sitemap_url!));
        default:
          return text(await deleteSitemap(site_url, sitemap_url!));
      }
    },
  );
}
