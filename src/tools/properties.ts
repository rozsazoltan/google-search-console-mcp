import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getGscService } from "../auth.js";
import { ALLOW_DESTRUCTIVE, OAUTH_MODE } from "../config.js";
import { describeError, siteMutationError, toApiError } from "../errors.js";
import { text } from "../result.js";

export function registerAuthTools(server: McpServer): void {
  server.registerTool(
    "get_capabilities",
    {
      title: "Get capabilities",
      description:
        "Get a full list of all available tools, current auth status, and how to get started. ALWAYS call this first when asked what tools are available, what this server can do, or how to get started.",
      inputSchema: {},
    },
    async () => {
      // Resolving the service is the only honest auth check: it runs the same
      // path every other tool does, including a token refresh.
      let authStatus: string;
      try {
        await getGscService();
        authStatus = "✅ Authenticated — ready to use all tools.";
      } catch (error) {
        authStatus =
          OAUTH_MODE === "headless"
            ? `❌ Not authenticated — call 'start_oauth' to begin the headless login flow.\nDetails: ${(error as Error).message}`
            : `❌ Not authenticated — call the 'reauthenticate' tool first to open a browser login window.\nDetails: ${(error as Error).message}`;
      }

      const authSection =
        OAUTH_MODE === "headless"
          ? `Authentication (headless mode — GSC_OAUTH_MODE=headless):
  - start_oauth: Get an authorization URL to visit in any browser
  - complete_oauth: Exchange the authorization code for access (call after start_oauth)
  - reauthenticate: Delete token and restart the headless auth flow`
          : `Authentication:
  - reauthenticate: Open browser OAuth login window. Call this if you see auth errors.`;

      const step1 =
        OAUTH_MODE === "headless"
          ? "1. If not authenticated, call 'start_oauth' to get an auth URL, visit it, then call 'complete_oauth' with the code."
          : "1. If not authenticated, call the 'reauthenticate' tool to complete OAuth login.";

      return text(`Google Search Console MCP Server

AUTH STATUS:
${authStatus}

GETTING STARTED:
${step1}
2. Call 'list_properties' to see all your GSC sites and get the exact site_url for other tools.
3. Use any tool below with the site_url from step 2.

AVAILABLE TOOLS:

${authSection}

Properties:
  - list_properties: List all GSC sites/properties you have access to (start here)
  - get_site_details: Get verification and ownership details for a site

Analytics & Reporting:
  - get_search_analytics: Top queries and pages with clicks, impressions, CTR, position
  - get_performance_overview: Summary of site performance for a time period
  - compare_search_periods: Compare performance between two time periods
  - get_search_by_page_query: Search terms driving traffic to a specific page
  - get_advanced_search_analytics: Advanced filtering by country, device, query, page

URL Inspection & Indexing:
  - inspect_url_enhanced: Detailed crawl/index status for a specific URL
  - batch_url_inspection: Inspect up to 10 URLs at once
  - check_indexing_issues: Check multiple URLs for indexing problems

Sitemaps:
  - get_sitemaps: List all sitemaps for a site
  - list_sitemaps_enhanced: Detailed sitemap info including errors and warnings
  - manage_sitemaps: Submit or delete sitemaps (requires GSC_ALLOW_DESTRUCTIVE=true for delete)

Destructive (disabled by default, set GSC_ALLOW_DESTRUCTIVE=true to enable):
  - add_site: Add a new property to GSC
  - delete_site: Remove a property from GSC
`);
    },
  );
}

export function registerPropertyTools(server: McpServer): void {
  server.registerTool(
    "list_properties",
    {
      title: "List properties",
      description:
        "List all Google Search Console (GSC) properties and sites the user has access to. Always call this first to get the exact site_url needed for other tools.",
      inputSchema: {},
    },
    async () => {
      try {
        const service = await getGscService();
        const { data } = await service.sites.list();
        const sites = data.siteEntry ?? [];
        if (sites.length === 0) return text("No Search Console properties found.");
        return text(
          JSON.stringify({
            count: sites.length,
            properties: sites.map((site) => ({
              site_url: site.siteUrl ?? "Unknown",
              permission_level: site.permissionLevel ?? "Unknown",
            })),
          }),
        );
      } catch (error) {
        return text(`Error retrieving properties: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "add_site",
    {
      title: "Add site",
      description:
        "Add a site to your Search Console properties. Requires GSC_ALLOW_DESTRUCTIVE=true.",
      inputSchema: {
        site_url: z
          .string()
          .describe(
            "The URL of the site to add (exact match, e.g. https://example.com/, or sc-domain:example.com for a domain property)",
          ),
      },
    },
    async ({ site_url }) => {
      // Checked per call rather than at registration so the tool stays visible
      // and can explain itself instead of silently missing.
      if (!ALLOW_DESTRUCTIVE) {
        return text(
          "Safety: add_site is a destructive operation that modifies your GSC account. Set GSC_ALLOW_DESTRUCTIVE=true in your environment to enable add/delete tools.",
        );
      }
      try {
        const service = await getGscService();
        const response = await service.sites.add({ siteUrl: site_url });
        const data = (response.data ?? {}) as { permissionLevel?: string | null };
        const lines = [`Site ${site_url} has been added to Search Console.`];
        if (data.permissionLevel) lines.push(`Permission level: ${data.permissionLevel}`);
        return text(lines.join("\n"));
      } catch (error) {
        // "already added" is an expected answer, not a failure; fold the URL into
        // the sentence so the reply reads like English.
        const mapped = siteMutationError(error, "add");
        return text(mapped.startsWith("already added") ? `Site ${site_url} ${mapped}` : mapped);
      }
    },
  );

  server.registerTool(
    "delete_site",
    {
      title: "Delete site",
      description:
        "Remove a site from your Search Console properties. Requires GSC_ALLOW_DESTRUCTIVE=true.",
      inputSchema: {
        site_url: z.string().describe("The exact GSC property URL to remove"),
      },
    },
    async ({ site_url }) => {
      // Same guard as add_site: deletion is irreversible for the property entry.
      if (!ALLOW_DESTRUCTIVE) {
        return text(
          "Safety: delete_site permanently removes a property from your GSC account. Set GSC_ALLOW_DESTRUCTIVE=true in your environment to enable add/delete tools.",
        );
      }
      try {
        const service = await getGscService();
        await service.sites.delete({ siteUrl: site_url });
        return text(`Site ${site_url} has been removed from Search Console.`);
      } catch (error) {
        const mapped = siteMutationError(error, "remove");
        return text(mapped.startsWith("was not found") ? `Site ${site_url} ${mapped}` : mapped);
      }
    },
  );

  server.registerTool(
    "get_site_details",
    {
      title: "Get site details",
      description: "Get detailed information about a specific Search Console property.",
      inputSchema: {
        site_url: z
          .string()
          .describe(
            "Exact GSC property URL from list_properties (e.g. https://example.com/ or sc-domain:example.com)",
          ),
      },
    },
    async ({ site_url }) => {
      try {
        const service = await getGscService();
        const response = await service.sites.get({ siteUrl: site_url });
        const data = (response.data ?? {}) as {
          permissionLevel?: string | null;
          siteVerificationInfo?: {
            verificationState?: string | null;
            verifiedUser?: string | null;
            verificationMethod?: string | null;
          };
          ownershipInfo?: { owner?: string | null; verificationMethod?: string | null };
        };
        const result: Record<string, unknown> = {
          site_url,
          permission_level: data.permissionLevel ?? "Unknown",
        };
        if (data.siteVerificationInfo) {
          result.verification = {
            state: data.siteVerificationInfo.verificationState ?? "Unknown",
            verified_user: data.siteVerificationInfo.verifiedUser,
            method: data.siteVerificationInfo.verificationMethod,
          };
        }
        if (data.ownershipInfo) {
          result.ownership = {
            owner: data.ownershipInfo.owner ?? "Unknown",
            verification_method: data.ownershipInfo.verificationMethod,
          };
        }
        return text(JSON.stringify(result));
      } catch (error) {
        if (toApiError(error).status === 404) return text(describeError("retrieving site details", error));
        return text(`Error retrieving site details: ${(error as Error).message}`);
      }
    },
  );
}
