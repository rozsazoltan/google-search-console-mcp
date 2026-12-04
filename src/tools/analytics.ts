import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getGscService } from "../auth.js";
import { DATA_STATE } from "../config.js";
import { siteNotFoundError, toApiError } from "../errors.js";
import { text } from "../result.js";

type Field = { dimension: string; operator: string; expression: string };

// GSC dates follow the property's reporting day, and "last 28 days" that a user
// reads as local midnight is what they expect. Building the string in local time
// avoids an off-by-one against UTC hosts.
export function localDate(daysAgo = 0): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function splitDimensions(dimensions: string): string[] {
  return dimensions.split(",").map((d) => d.trim()).filter(Boolean);
}

// The API returns dimension values positionally in keys[], so the names from the
// request are the only way to tell which value is a query and which is a page.
function shapeRows(rows: any[], dimensions: string[]) {
  return rows.map((row) => {
    const entry: Record<string, unknown> = {};
    dimensions.forEach((dim, i) => {
      entry[dim] = row.keys?.[i] ?? null;
    });
    entry.clicks = row.clicks ?? 0;
    entry.impressions = row.impressions ?? 0;
    entry.ctr = round(row.ctr ?? 0, 4);
    entry.position = round(row.position ?? 0, 1);
    return entry;
  });
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const siteUrlParam = z
  .string()
  .describe(
    "Exact GSC property URL from list_properties (e.g. https://example.com/ or sc-domain:example.com)",
  );

export function registerAnalyticsTools(server: McpServer): void {
  server.registerTool(
    "get_search_analytics",
    {
      title: "Search analytics",
      description:
        "Get search analytics data (top queries, pages, devices, countries) with clicks, impressions, CTR and position.",
      inputSchema: {
        site_url: siteUrlParam,
        days: z.number().int().default(28).describe("Number of days to look back"),
        dimensions: z
          .string()
          .default("query")
          .describe("Comma-separated dimensions: query, page, device, country, date"),
        row_limit: z.number().int().default(20).describe("Rows to return (max 500)"),
      },
    },
    async ({ site_url, days, dimensions, row_limit }) => {
      try {
        const service = await getGscService();
        const startDate = localDate(days);
        const endDate = localDate(0);
        const dimensionList = splitDimensions(dimensions);
        const { data } = await service.searchanalytics.query({
          siteUrl: site_url,
          requestBody: {
            startDate,
            endDate,
            dimensions: dimensionList,
            rowLimit: Math.min(Math.max(1, row_limit), 500),
            dataState: DATA_STATE,
          },
        });

        const rows = shapeRows(data.rows ?? [], dimensionList);
        if (rows.length === 0) return text(`No search analytics data found for ${site_url} in the last ${days} days.`);

        return text(
          JSON.stringify({
            site_url,
            date_range: { start: startDate, end: endDate, days },
            dimensions: dimensionList,
            row_count: rows.length,
            rows,
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error retrieving search analytics: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "get_performance_overview",
    {
      title: "Performance overview",
      description: "Summary of site performance (totals + daily trend) for a time period.",
      inputSchema: {
        site_url: siteUrlParam,
        days: z.number().int().default(28).describe("Number of days to look back"),
      },
    },
    async ({ site_url, days }) => {
      try {
        const service = await getGscService();
        const startDate = localDate(days);
        const endDate = localDate(0);

        // Empty dimensions means "aggregate everything": one row of site totals.
        const { data: total } = await service.searchanalytics.query({
          siteUrl: site_url,
          requestBody: { startDate, endDate, dimensions: [], rowLimit: 1, dataState: DATA_STATE },
        });
        const { data: byDate } = await service.searchanalytics.query({
          siteUrl: site_url,
          requestBody: { startDate, endDate, dimensions: ["date"], rowLimit: days, dataState: DATA_STATE },
        });

        const totalRow = total.rows?.[0];
        if (!totalRow) return text(`No performance data available for ${site_url} in the last ${days} days.`);

        // The API does not promise an order when a date dimension is requested.
        const dailyTrend = (byDate.rows ?? [])
          .slice()
          .sort((a, b) => String(a.keys?.[0]).localeCompare(String(b.keys?.[0])))
          .map((row) => ({
            date: row.keys?.[0],
            clicks: row.clicks ?? 0,
            impressions: row.impressions ?? 0,
            ctr: round(row.ctr ?? 0, 4),
            position: round(row.position ?? 0, 1),
          }));

        return text(
          JSON.stringify({
            site_url,
            date_range: { start: startDate, end: endDate, days },
            totals: {
              clicks: totalRow.clicks ?? 0,
              impressions: totalRow.impressions ?? 0,
              ctr: round(totalRow.ctr ?? 0, 4),
              position: round(totalRow.position ?? 0, 1),
            },
            daily_trend: dailyTrend,
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error retrieving performance overview: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "get_advanced_search_analytics",
    {
      title: "Advanced search analytics",
      description:
        "Search analytics with date range, filters, sorting and pagination. Use this for bulk exports beyond 500 rows.",
      inputSchema: {
        site_url: siteUrlParam,
        start_date: z.string().optional().describe("Start date YYYY-MM-DD (default: 28 days ago)"),
        end_date: z.string().optional().describe("End date YYYY-MM-DD (default: today)"),
        dimensions: z.string().default("query").describe("Comma-separated dimensions"),
        search_type: z.string().default("WEB").describe("WEB, IMAGE, VIDEO, NEWS or DISCOVER"),
        row_limit: z.number().int().default(1000).describe("Rows to return (max 25000)"),
        start_row: z.number().int().default(0).describe("Pagination offset"),
        sort_by: z.string().default("clicks").describe("clicks, impressions, ctr or position"),
        sort_direction: z.string().default("descending").describe("ascending or descending"),
        filter_dimension: z.string().optional().describe("query, page, country or device"),
        filter_operator: z.string().default("contains").describe("contains, equals, notContains, notEquals"),
        filter_expression: z.string().optional().describe("Filter value"),
        filters: z
          .string()
          .optional()
          .describe(
            'JSON array for AND filters, e.g. [{"dimension":"country","operator":"equals","expression":"usa"}]',
          ),
        data_state: z.string().optional().describe("all (default) or final"),
      },
    },
    async (args) => {
      const {
        site_url,
        dimensions,
        search_type,
        row_limit,
        start_row,
        sort_by,
        sort_direction,
        filter_dimension,
        filter_operator,
        filter_expression,
        filters,
        data_state,
      } = args;
      try {
        const service = await getGscService();
        const startDate = args.start_date ?? localDate(28);
        const endDate = args.end_date ?? localDate(0);

        const resolvedDataState = (data_state ?? DATA_STATE).toLowerCase().trim();
        if (resolvedDataState !== "all" && resolvedDataState !== "final") {
          return text(
            `Invalid data_state value '${data_state}'. Accepted values are 'all' (matches GSC dashboard) or 'final' (2-3 day lag).`,
          );
        }

        const dimensionList = splitDimensions(dimensions);
        const effectiveRowLimit = Math.min(row_limit, 25000);
        const request: Record<string, unknown> = {
          startDate: startDate,
          endDate: endDate,
          dimensions: dimensionList,
          rowLimit: effectiveRowLimit,
          startRow: start_row,
          searchType: search_type.toUpperCase(),
          dataState: resolvedDataState,
        };

        let activeFilters: Field[] = [];
        if (filters) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(filters);
          } catch {
            return text("Invalid filters JSON. Please provide a valid JSON array of filter objects.");
          }
          if (!Array.isArray(parsed) || parsed.length === 0) {
            return text("Invalid filters value. Expected a non-empty JSON array of filter objects.");
          }
          for (const filter of parsed as Record<string, unknown>[]) {
            if (!filter.dimension || !filter.operator || !filter.expression) {
              return text(
                `Each filter object must have 'dimension', 'operator', and 'expression' keys. Invalid filter: ${JSON.stringify(filter)}`,
              );
            }
          }
          activeFilters = parsed as Field[];
          request.dimensionFilterGroups = [{ filters: activeFilters }];
        } else if (filter_dimension && filter_expression) {
          activeFilters = [
            { dimension: filter_dimension, operator: filter_operator, expression: filter_expression },
          ];
          request.dimensionFilterGroups = [{ filters: activeFilters }];
        }

        const { data } = await service.searchanalytics.query({
          siteUrl: site_url,
          requestBody: request as any,
        });

        if (!data.rows || data.rows.length === 0) {
          let message = `No search analytics data found for ${site_url} with the specified parameters.\n\nParameters used:\n- Date range: ${startDate} to ${endDate}\n- Dimensions: ${dimensions}\n- Search type: ${search_type}\n`;
          if (activeFilters.length > 0) {
            message += "- Filters:\n";
            for (const filter of activeFilters) {
              message += `    ${filter.dimension} ${filter.operator} '${filter.expression}'\n`;
            }
          } else {
            message += "- No filter applied\n";
          }
          return text(message);
        }

        const rows = shapeRows(data.rows, dimensionList) as Array<Record<string, any>>;
        // The query API has no sort parameter and always returns rows by clicks,
        // so any other ordering applies to this page only.
        // shortcut: sorting is page-local until the API grows a sort field.
        const validMetrics = ["clicks", "impressions", "ctr", "position"];
        if (validMetrics.includes(sort_by)) {
          const direction = sort_direction.toLowerCase() === "ascending" ? 1 : -1;
          rows.sort((a, b) => (Number(a[sort_by]) - Number(b[sort_by])) * direction);
        }

        // There is no total count in the response, so a full page is the only
        // hint that more rows exist.
        const hasMore = data.rows.length === effectiveRowLimit;
        return text(
          JSON.stringify({
            site_url,
            date_range: { start: startDate, end: endDate },
            search_type,
            dimensions: dimensionList,
            filters_applied: activeFilters,
            pagination: {
              start_row,
              row_count: rows.length,
              has_more: hasMore,
              next_start_row: hasMore ? start_row + effectiveRowLimit : null,
            },
            rows,
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error retrieving advanced search analytics: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "get_search_by_page_query",
    {
      title: "Search by page",
      description: "Search terms driving traffic to a specific page, with totals.",
      inputSchema: {
        site_url: siteUrlParam,
        page_url: z.string().describe("The specific page URL to analyze"),
        days: z.number().int().default(28).describe("Number of days to look back"),
        row_limit: z.number().int().default(20).describe("Rows to return (max 500)"),
      },
    },
    async ({ site_url, page_url, days, row_limit }) => {
      try {
        const service = await getGscService();
        const startDate = localDate(days);
        const endDate = localDate(0);
        const { data } = await service.searchanalytics.query({
          siteUrl: site_url,
          requestBody: {
            startDate,
            endDate,
            dimensions: ["query"],
            dimensionFilterGroups: [
              { filters: [{ dimension: "page", operator: "equals", expression: page_url }] },
            ],
            rowLimit: Math.min(Math.max(1, row_limit), 500),
            dataState: DATA_STATE,
          },
        });

        const rows = (data.rows ?? []).map((row) => ({
          query: row.keys?.[0] ?? "Unknown",
          clicks: row.clicks ?? 0,
          impressions: row.impressions ?? 0,
          ctr: round(row.ctr ?? 0, 4),
          position: round(row.position ?? 0, 1),
        }));

        if (rows.length === 0) {
          return text(`No search data found for page ${page_url} in the last ${days} days.`);
        }

        const totalClicks = rows.reduce((sum, row) => sum + row.clicks, 0);
        const totalImpressions = rows.reduce((sum, row) => sum + row.impressions, 0);

        return text(
          JSON.stringify({
            site_url,
            page_url,
            date_range: { start: startDate, end: endDate, days },
            totals: {
              clicks: totalClicks,
              impressions: totalImpressions,
              avg_ctr: totalImpressions > 0 ? round(totalClicks / totalImpressions, 4) : 0,
            },
            row_count: rows.length,
            rows,
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error retrieving page query data: ${(error as Error).message}`);
      }
    },
  );

  server.registerTool(
    "compare_search_periods",
    {
      title: "Compare periods",
      description:
        "Compare search analytics between two periods. Period 1 is the analyzed period, period 2 the baseline; deltas are period 1 relative to period 2.",
      inputSchema: {
        site_url: siteUrlParam,
        period1_start: z.string().describe("Period 1 start date YYYY-MM-DD"),
        period1_end: z.string().describe("Period 1 end date YYYY-MM-DD"),
        period2_start: z.string().describe("Period 2 start date YYYY-MM-DD"),
        period2_end: z.string().describe("Period 2 end date YYYY-MM-DD"),
        dimensions: z.string().default("query").describe("Comma-separated dimensions"),
        limit: z.number().int().default(10).describe("Top results to compare"),
      },
    },
    async ({ site_url, period1_start, period1_end, period2_start, period2_end, dimensions, limit }) => {
      try {
        const service = await getGscService();
        const dimensionList = splitDimensions(dimensions);

        const [{ data: period1 }, { data: period2 }] = await Promise.all([
          service.searchanalytics.query({
            siteUrl: site_url,
            requestBody: {
              startDate: period1_start,
              endDate: period1_end,
              dimensions: dimensionList,
              rowLimit: 1000,
              dataState: DATA_STATE,
            },
          }),
          service.searchanalytics.query({
            siteUrl: site_url,
            requestBody: {
              startDate: period2_start,
              endDate: period2_end,
              dimensions: dimensionList,
              rowLimit: 1000,
              dataState: DATA_STATE,
            },
          }),
        ]);

        const p1Rows = period1.rows ?? [];
        const p2Rows = period2.rows ?? [];
        if (p1Rows.length === 0 && p2Rows.length === 0) {
          return text(`No data found for either period for ${site_url}.`);
        }

        // Dimensions are not known ahead of time, so the key tuple is the identity.
        const keyOf = (row: any) => JSON.stringify(row.keys ?? []);
        const p1Map = new Map(p1Rows.map((row) => [keyOf(row), row]));
        const p2Map = new Map(p2Rows.map((row) => [keyOf(row), row]));
        const allKeys = new Set([...p1Map.keys(), ...p2Map.keys()]);

        const comparison = [...allKeys].map((key) => {
          const p1 = p1Map.get(key) ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
          const p2 = p2Map.get(key) ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
          const clicks1 = p1.clicks ?? 0;
          const clicks2 = p2.clicks ?? 0;
          const imp1 = p1.impressions ?? 0;
          const imp2 = p2.impressions ?? 0;
          return {
            key: JSON.parse(key) as string[],
            p1_clicks: clicks1,
            p2_clicks: clicks2,
            click_diff: clicks1 - clicks2,
            click_pct: clicks2 > 0 ? round(((clicks1 - clicks2) / clicks2) * 100, 1) : null,
            p1_impressions: imp1,
            p2_impressions: imp2,
            imp_diff: imp1 - imp2,
            imp_pct: imp2 > 0 ? round(((imp1 - imp2) / imp2) * 100, 1) : null,
            p1_ctr: round(p1.ctr ?? 0, 4),
            p2_ctr: round(p2.ctr ?? 0, 4),
            ctr_diff: round((p1.ctr ?? 0) - (p2.ctr ?? 0), 4),
            p1_position: round(p1.position ?? 0, 1),
            p2_position: round(p2.position ?? 0, 1),
            // Position is inverted on purpose: a lower number is a better rank, so
            // a positive diff means the site moved up.
            position_diff: round((p2.position ?? 0) - (p1.position ?? 0), 1),
          };
        });

        // Biggest movers first, in either direction: losses matter as much as gains.
        comparison.sort((a, b) => Math.abs(b.click_diff) - Math.abs(a.click_diff));
        const shown = comparison.slice(0, limit);

        return text(
          JSON.stringify({
            site_url,
            period1: { start: period1_start, end: period1_end },
            period2: { start: period2_start, end: period2_end },
            dimensions: dimensionList,
            total_items: comparison.length,
            showing: shown.length,
            comparison: shown,
          }),
        );
      } catch (error) {
        if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
        return text(`Error comparing search periods: ${(error as Error).message}`);
      }
    },
  );
}
