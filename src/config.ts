import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function expandPath(value: string | undefined): string | null {
  if (!value) return null;
  let out = value.replace(/^~(?=$|[\\/])/, homedir());
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, a, b) => process.env[a || b] ?? "");
  out = out.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (_, a) => process.env[a] ?? "");
  return resolve(out);
}

const flag = (name: string) => ["true", "1", "yes"].includes((process.env[name] ?? "").toLowerCase());

export const ALLOW_DESTRUCTIVE = flag("GSC_ALLOW_DESTRUCTIVE");
export const SKIP_OAUTH = flag("GSC_SKIP_OAUTH");

export const OAUTH_MODE = (process.env.GSC_OAUTH_MODE ?? "local").trim().toLowerCase() || "local";
if (OAUTH_MODE !== "local" && OAUTH_MODE !== "headless") {
  throw new Error(
    `Invalid GSC_OAUTH_MODE value '${OAUTH_MODE}'. Accepted values are 'local' (default, opens browser) or 'headless' (interactive tool calls).`,
  );
}

const dataState = (process.env.GSC_DATA_STATE ?? "all").trim().toLowerCase();
if (dataState !== "all" && dataState !== "final") {
  throw new Error(
    `Invalid GSC_DATA_STATE value '${dataState}'. Accepted values are 'all' (default, matches GSC dashboard) or 'final' (2-3 day lag).`,
  );
}
export const DATA_STATE = dataState as "all" | "final";

export const READONLY_SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly"];
export const WRITE_SCOPES = ["https://www.googleapis.com/auth/webmasters"];
export const SCOPES = ALLOW_DESTRUCTIVE ? WRITE_SCOPES : READONLY_SCOPES;

export const APP_DIR = "mcp-gsc";

export const SCRIPT_DIR = import.meta.dirname ?? process.cwd();

export const GSC_CREDENTIALS_PATH = expandPath(process.env.GSC_CREDENTIALS_PATH);
export const GSC_CREDENTIALS_JSON = process.env.GSC_CREDENTIALS || null;
export const POSSIBLE_CREDENTIAL_PATHS = [
  GSC_CREDENTIALS_PATH,
  join(SCRIPT_DIR, "service_account_credentials.json"),
  join(process.cwd(), "service_account_credentials.json"),
].filter((p): p is string => Boolean(p));

export const OAUTH_CLIENT_SECRETS_FILE_EXPLICIT = Boolean(process.env.GSC_OAUTH_CLIENT_SECRETS_FILE);
export const OAUTH_CLIENT_SECRETS_FILE =
  expandPath(process.env.GSC_OAUTH_CLIENT_SECRETS_FILE) ?? join(SCRIPT_DIR, "client_secrets.json");

export const OAUTH_CLIENT_SECRETS_JSON = process.env.GSC_OAUTH_CLIENT_SECRETS || null;

function platformConfigDir(): string {
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), APP_DIR);
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", APP_DIR);
  }
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), APP_DIR);
}

export const CONFIG_DIR = process.env.GSC_CONFIG_DIR || platformConfigDir();
export const TOKEN_FILE = join(CONFIG_DIR, "token.json");

export const DEFAULT_LOOPBACK_REDIRECT = "http://localhost";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
