import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { CodeChallengeMethod, GoogleAuth, OAuth2Client, type Credentials } from "google-auth-library";
import { searchconsole, searchconsole_v1 } from "@googleapis/searchconsole";
import {
  CONFIG_DIR,
  DEFAULT_LOOPBACK_REDIRECT,
  GSC_CREDENTIALS_JSON,
  GSC_CREDENTIALS_PATH,
  OAUTH_CLIENT_SECRETS_FILE,
  OAUTH_CLIENT_SECRETS_FILE_EXPLICIT,
  OAUTH_CLIENT_SECRETS_JSON,
  OAUTH_MODE,
  POSSIBLE_CREDENTIAL_PATHS,
  SCOPES,
  SKIP_OAUTH,
  TOKEN_FILE,
} from "./config.js";

type ClientConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

type PendingOAuth = {
  client: OAuth2Client;
  codeVerifier: string;
  redirectUri: string;
};

// Tool calls arrive one at a time, so the half-finished flow lives in a module
// variable instead of a session store. Only one authorization can be in flight.
let pendingOAuth: PendingOAuth | null = null;

export function hasPendingOAuth(): boolean {
  return pendingOAuth !== null;
}

function readClientConfig(): ClientConfig {
  let raw: unknown;
  if (OAUTH_CLIENT_SECRETS_JSON) {
    raw = JSON.parse(OAUTH_CLIENT_SECRETS_JSON);
  } else {
    if (!existsSync(OAUTH_CLIENT_SECRETS_FILE)) {
      throw new Error(
        `OAuth client secrets file not found (${OAUTH_CLIENT_SECRETS_FILE}). Set GSC_OAUTH_CLIENT_SECRETS_FILE to its absolute path or GSC_OAUTH_CLIENT_SECRETS to the raw JSON.`,
      );
    }
    raw = JSON.parse(readFileSync(OAUTH_CLIENT_SECRETS_FILE, "utf8"));
  }

  // Google puts desktop clients under "installed" and web clients under "web".
  // A web client only works if its redirect URI is registered, so desktop is
  // the shape we expect; the fallback keeps odd downloads working.
  const entry = (raw as Record<string, Record<string, unknown>>).installed ??
    (raw as Record<string, Record<string, unknown>>).web ?? {};
  const clientId = entry.client_id as string | undefined;
  if (!clientId) throw new Error("OAuth client secrets are missing client_id.");
  const clientSecret = (entry.client_secret as string | undefined) ?? "";
  const redirectUris = (entry.redirect_uris as string[] | undefined) ?? [];
  // Google retired the OOB copy/paste redirect, so the only usable URIs are
  // loopback ones. Prefer them over whatever else the file lists.
  const loopback = redirectUris.filter(
    (u) => u.startsWith("http://localhost") || u.startsWith("http://127.0.0.1"),
  );
  return {
    clientId,
    clientSecret,
    redirectUri: loopback[0] ?? redirectUris[0] ?? DEFAULT_LOOPBACK_REDIRECT,
  };
}

function newOAuthClient(config: ClientConfig): OAuth2Client {
  return new OAuth2Client({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
  });
}

function saveToken(client: OAuth2Client): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(TOKEN_FILE, JSON.stringify(client.credentials, null, 2), { mode: 0o600 });
  try {
    chmodSync(TOKEN_FILE, 0o600);
  } catch {
    // Windows ignores POSIX modes; the file is still user-scoped by the directory ACL.
  }
}

function loadToken(client: OAuth2Client): Credentials | null {
  if (!existsSync(TOKEN_FILE)) return null;
  try {
    const creds = JSON.parse(readFileSync(TOKEN_FILE, "utf8")) as Credentials;
    client.setCredentials(creds);
    return creds;
  } catch {
    return null;
  }
}

export async function getOAuthClient(): Promise<OAuth2Client> {
  const config = readClientConfig();
  const client = newOAuthClient(config);
  const creds = loadToken(client);

  if (creds) {
    // One minute of slack: a token that dies mid-request is worse than a
    // refresh we did not strictly need.
    const expired = typeof creds.expiry_date === "number" && creds.expiry_date < Date.now() + 60_000;
    if (!expired) return client;

    if (creds.refresh_token) {
      try {
        await client.getAccessToken();
        saveToken(client);
        return client;
      } catch (error) {
        // Do not delete the token: a transient failure must not destroy a working
        // credential. Fall through to a fresh flow, which overwrites on success.
        console.error(`Token refresh failed: ${(error as Error).message}`);
      }
    }
  }

  if (OAUTH_MODE === "headless") {
    throw new Error(
      "No valid OAuth token found and GSC_OAUTH_MODE=headless — cannot open a browser automatically. Call the 'start_oauth' tool to get an authorization URL, then call 'complete_oauth' with the code.",
    );
  }

  return runLocalFlow(config);
}

async function runLocalFlow(config: ClientConfig): Promise<OAuth2Client> {
  const client = newOAuthClient(config);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();

  // Listen on an ephemeral port and hand Google that exact URL, so two servers
  // started at once do not fight over 3001.
  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    let redirectUri = "";
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const received = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(error ? `Authorization failed: ${error}` : "Authentication complete. You can close this window.");
      server.close();
      if (received) resolve({ code: received, redirectUri });
      else reject(new Error(error ?? "No authorization code returned."));
    });

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      redirectUri = `http://127.0.0.1:${port}`;
      // access_type=offline gets a refresh token; prompt=consent forces Google
      // to hand one out again on reauth, which it otherwise skips for a known
      // account and leaves us with an hour-long token.
      const authUrl = client.generateAuthUrl({
        access_type: "offline",
        scope: SCOPES,
        prompt: "consent",
        redirect_uri: redirectUri,
        code_challenge_method: CodeChallengeMethod.S256,
        code_challenge: codeChallenge,
      });
      console.error(`Open this URL in your browser to authorize Google Search Console:\n${authUrl}`);
    });

    // unref so a forgotten browser tab cannot keep the process alive.
    setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for the browser authorization (5 minutes)."));
    }, 300_000).unref();
  });

  const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
  client.setCredentials(tokens);
  saveToken(client);
  return client;
}

export async function startOAuth(): Promise<string> {
  if (OAUTH_MODE !== "headless") {
    return "Error: start_oauth is only available when GSC_OAUTH_MODE=headless. Set that environment variable and restart the MCP server to use the headless OAuth flow.";
  }

  let config: ClientConfig;
  try {
    config = readClientConfig();
  } catch (error) {
    return `Error: ${(error as Error).message}`;
  }

  const client = newOAuthClient(config);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();

  const authUrl = client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
    redirect_uri: config.redirectUri,
    code_challenge_method: CodeChallengeMethod.S256,
    code_challenge: codeChallenge,
  });

  // The code verifier only exists here, so it has to survive until complete_oauth.
  pendingOAuth = { client, codeVerifier, redirectUri: config.redirectUri };

  return JSON.stringify({
    status: "pending",
    auth_url: authUrl,
    redirect_uri: config.redirectUri,
    instructions:
      "You MUST show the auth_url to the user and ask them to open it in their browser. After they sign in and authorize, the browser goes to a localhost page that fails to load; the authorization code is in the address bar. Ask the user to copy that full URL (or just the code), then call complete_oauth with it. Do NOT attempt to open the URL yourself — the user must do this in their own browser.",
  });
}

export function extractAuthCode(value: string): string {
  const trimmed = value.trim();
  // A bare code contains neither "?" nor "="; anything else is a redirect URL.
  if (!trimmed.includes("?") && !trimmed.includes("code=")) return trimmed;
  const query = trimmed.includes("?") ? trimmed.slice(trimmed.indexOf("?") + 1) : trimmed;
  const params = new URLSearchParams(query);
  const error = params.get("error");
  if (error) throw new Error(`Google returned an error instead of a code: ${error}`);
  return params.get("code") ?? trimmed;
}

export async function completeOAuth(authorizationCode: string): Promise<string> {
  if (OAUTH_MODE !== "headless") {
    return "Error: complete_oauth is only available when GSC_OAUTH_MODE=headless.";
  }
  if (!pendingOAuth) {
    return "Error: No pending OAuth flow. Call start_oauth first to get an authorization URL.";
  }

  try {
    const code = extractAuthCode(authorizationCode);
    const { tokens } = await pendingOAuth.client.getToken({
      code,
      codeVerifier: pendingOAuth.codeVerifier,
      redirect_uri: pendingOAuth.redirectUri,
    });
    const client = pendingOAuth.client;
    client.setCredentials(tokens);
    saveToken(client);
    pendingOAuth = null;
    return JSON.stringify({
      status: "success",
      message: "Successfully authenticated. You can now use all GSC tools.",
    });
  } catch (error) {
    return `Error completing OAuth: ${(error as Error).message}`;
  }
}

// Hosts that inject secrets usually paste the key into an env var, so the raw
// JSON wins over any file on disk. A broken value is a hard error: silently
// falling back to a stale key file would be confusing.
async function serviceAccountAuth(): Promise<searchconsole_v1.Searchconsole | null> {
  if (GSC_CREDENTIALS_JSON) {
    try {
      const credentials = JSON.parse(GSC_CREDENTIALS_JSON) as { client_email?: string; private_key?: string };
      const auth = new GoogleAuth({ credentials, scopes: SCOPES });
      return searchconsole({ version: "v1", auth });
    } catch (error) {
      throw new Error(
        `GSC_CREDENTIALS is set but does not contain a usable service account JSON key: ${(error as Error).message}`,
      );
    }
  }

  for (const path of POSSIBLE_CREDENTIAL_PATHS) {
    if (!existsSync(path)) continue;
    try {
      const credentials = JSON.parse(readFileSync(path, "utf8")) as {
        client_email?: string;
        private_key?: string;
      };
      const auth = new GoogleAuth({ credentials, scopes: SCOPES });
      return searchconsole({ version: "v1", auth });
    } catch {
      // Unparseable or incomplete key file: try the next candidate path.
      continue;
    }
  }
  return null;
}

export async function getGscService(): Promise<searchconsole_v1.Searchconsole> {
  if (GSC_CREDENTIALS_PATH && !existsSync(GSC_CREDENTIALS_PATH)) {
    throw new Error(
      `GSC_CREDENTIALS_PATH is set to '${GSC_CREDENTIALS_PATH}' but the file does not exist. Use an absolute path.`,
    );
  }
  if (OAUTH_CLIENT_SECRETS_FILE_EXPLICIT && !existsSync(OAUTH_CLIENT_SECRETS_FILE)) {
    throw new Error(
      `GSC_OAUTH_CLIENT_SECRETS_FILE is set to '${OAUTH_CLIENT_SECRETS_FILE}' but the file does not exist.`,
    );
  }

  // Headless always goes through OAuth first: the tools that complete the flow
  // only make sense while no token exists, so a service account must not short
  // circuit it.
  if (!SKIP_OAUTH || OAUTH_MODE === "headless") {
    try {
      const client = await getOAuthClient();
      return searchconsole({ version: "v1", auth: client as unknown as GoogleAuth });
    } catch (error) {
      // In headless mode the OAuth error is the instruction the user needs.
      if (OAUTH_MODE === "headless") throw error;
      console.error(`OAuth authentication failed: ${(error as Error).message}`);
    }
  }

  const service = await serviceAccountAuth();
  if (service) return service;

  throw new Error(
    `Authentication failed. Either set GSC_OAUTH_CLIENT_SECRETS_FILE to the absolute path of your client_secrets.json (then call 'reauthenticate'), or set GSC_CREDENTIALS_PATH / GSC_CREDENTIALS for a service account.`,
  );
}

export async function reauthenticate(): Promise<string> {
  let tokenDeleted = false;
  if (existsSync(TOKEN_FILE)) {
    rmSync(TOKEN_FILE, { force: true });
    tokenDeleted = true;
  }

  if (!OAUTH_CLIENT_SECRETS_JSON && !existsSync(OAUTH_CLIENT_SECRETS_FILE)) {
    return "Error: OAuth client secrets file not found. Cannot start new authentication flow. Set GSC_OAUTH_CLIENT_SECRETS_FILE or GSC_OAUTH_CLIENT_SECRETS.";
  }

  if (OAUTH_MODE === "headless") {
    const result = JSON.parse(await startOAuth()) as Record<string, unknown>;
    result.message = (tokenDeleted ? "Previous session deleted. " : "") + "Call complete_oauth after authorizing.";
    return JSON.stringify(result);
  }

  const client = await runLocalFlow(readClientConfig());
  saveToken(client);
  return tokenDeleted
    ? "Previous session deleted. Successfully authenticated with a new Google account."
    : "Successfully authenticated with a new Google account.";
}

export const _internal = { readClientConfig, loadToken, extractAuthCode }
