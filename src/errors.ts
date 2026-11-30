export function siteNotFoundError(siteUrl: string): string {
  const lines = [`Property '${siteUrl}' not found (404). Possible causes:\n`];
  lines.push(
    "1. The site_url doesn't exactly match what is in GSC. Run list_properties to get the exact string to use.",
  );
  if (siteUrl.startsWith("sc-domain:")) {
    lines.push(
      "2. Domain properties require the service account to be explicitly added under GSC Settings > Users and permissions for that specific domain property. OAuth users must also have verified access to it.",
    );
  } else {
    lines.push(
      "2. If your property is a domain property (covers all subdomains), the correct format is 'sc-domain:example.com', not a full URL.",
    );
  }
  lines.push("3. The authenticated account may not have access to this property.");
  return lines.join("\n");
}

export type ApiError = {
  status: number;
  message: string;
  reason: string;
};

// googleapis rejects with a gaxios error: the HTTP status hides under response.status,
// while a thrown-in-code error carries it as code. Google's own wording lives inside
// response.data.error, which is a string when the client did not parse it.
export function toApiError(error: unknown): ApiError {
  const e = error as {
    response?: { status?: number; data?: unknown };
    code?: number | string;
    message?: string;
  };
  const status = Number(e?.response?.status ?? e?.code ?? 0) || 0;
  const data = e?.response?.data as
    | { error?: { message?: string; errors?: Array<{ reason?: string }> } }
    | string
    | undefined;
  const parsed = typeof data === "string" ? safeJson(data) : data;
  const message = parsed?.error?.message ?? e?.message ?? String(error);
  const reason = parsed?.error?.errors?.[0]?.reason ?? "";
  return { status, message, reason };
}

function safeJson(text: string): { error?: { message?: string; errors?: Array<{ reason?: string }> } } | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function isNotFound(error: unknown): boolean {
  return toApiError(error).status === 404;
}

export function describeError(prefix: string, error: unknown): string {
  const { status, message } = toApiError(error);
  return status ? `Error ${prefix}: HTTP ${status} — ${message}` : `Error ${prefix}: ${message}`;
}

/**
 * Shared mapping for the site add/delete calls, mirroring the Python server.
 *
 * Note the 409 and 404 branches return a bare predicate ("already added to Search
 * Console.") so the caller can prefix the site URL and read as one sentence.
 */
export function siteMutationError(error: unknown, action: "add" | "remove"): string {
  const { status, message, reason } = toApiError(error);
  const verb = action === "add" ? "adding" : "removing";
  switch (status) {
    case 409:
      return action === "add" ? "already added to Search Console." : `Error ${verb} site: HTTP 409 — ${message}`;
    case 404:
      return action === "remove" ? "was not found in Search Console." : `Error ${verb} site: HTTP 404 — ${message}`;
    case 403:
      if (reason === "forbidden") {
        return action === "add"
          ? "Error: You don't have permission to add this site. Please verify ownership first."
          : "Error: You don't have permission to remove this site.";
      }
      if (reason === "quotaExceeded") return "Error: API quota exceeded. Please try again later.";
      return `Error: Permission denied. ${message}`;
    case 400:
      if (reason === "invalidParameter")
        return "Error: Invalid site URL format. Please check the URL format and try again.";
      return `Error: Bad request. ${message}`;
    case 401:
      return "Error: Unauthorized. Please check your credentials.";
    case 429:
      return "Error: Too many requests. Please try again later.";
    case 500:
      return "Error: Internal server error from Google Search Console API. Please try again later.";
    case 503:
      return "Error: Service unavailable. Google Search Console API is currently down. Please try again later.";
    default:
      return `Error ${verb} site (HTTP ${status || "unknown"}): ${message}`;
  }
}
