"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { exec } = require("node:child_process");

const APP_ROOT = __dirname;
const APP_HOST = "127.0.0.1";
const APP_PORT = 4173;
const APP_ORIGIN = `http://${APP_HOST}:${APP_PORT}`;
const SESSION_COOKIE = "ethereal-session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_SALT = Buffer.from("2VMz2jbDk2rRQiptVla7nA==", "base64");
const USERNAME_HASH = Buffer.from("yZkFp/pQBqdEsY4+dWOyK6I55tZHutY/r6FsofonH/g=", "base64");
const PASSWORD_HASH = Buffer.from("e6wYB2a9YFGyBgV88KoHrH6DzV2xCe+LzkGNlpK+4I8=", "base64");
const SYNC_FILENAME = "EtherealCollections.json";
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const TOKEN_DIRECTORY = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Ethereal Collections");
const TOKEN_PATH = path.join(TOKEN_DIRECTORY, "cloud-tokens.json");
const CONFIG_PATH = path.join(APP_ROOT, "cloud-config.json");
const STATIC_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};
const PROVIDERS = {
  google: {
    clientId: "",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/drive.appdata",
    refreshScope: "https://www.googleapis.com/auth/drive.appdata"
  },
  microsoft: {
    clientId: "",
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "offline_access Files.ReadWrite.AppFolder",
    refreshScope: "offline_access Files.ReadWrite.AppFolder"
  }
};

let refreshTokens = {};
const accessTokens = new Map();
let activeAuthorization = null;
let syncQueue = Promise.resolve();
let shuttingDown = false;
const sessions = new Map();

const hashCredential = (value) => crypto.pbkdf2Sync(value, LOGIN_SALT, 200000, 32, "sha256");

const verifyCredentials = (username, password) => {
  if (typeof username !== "string" || typeof password !== "string") return false;
  const usernameMatches = crypto.timingSafeEqual(hashCredential(username), USERNAME_HASH);
  const passwordMatches = crypto.timingSafeEqual(hashCredential(password), PASSWORD_HASH);
  return usernameMatches && passwordMatches;
};

const getSessionToken = (request) => {
  const cookie = (request.headers.cookie || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? cookie.slice(SESSION_COOKIE.length + 1) : "";
};

const hasValidSession = (request) => {
  const token = getSessionToken(request);
  const expiresAt = sessions.get(token);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
};

const issueSession = (response) => {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`);
};

const clearSession = (request, response) => {
  sessions.delete(getSessionToken(request));
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
};

const renderLoginPage = (errorMessage = "") => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f5f6f2">
  <title>Sign in — Ethereal Collections</title>
  <style>
    * { box-sizing: border-box; }
    body { align-items: center; background: #f5f6f2; color: #202b27; display: flex; font-family: system-ui, sans-serif; justify-content: center; margin: 0; min-height: 100vh; padding: 24px; }
    main { background: white; border: 1px solid #e8ebe6; border-radius: 14px; box-shadow: 0 12px 35px rgba(32,43,39,.07); max-width: 400px; padding: 32px; width: 100%; }
    h1 { font-size: 25px; margin: 0 0 8px; }
    p { color: #78827d; line-height: 1.5; margin: 0 0 24px; }
    label { display: block; font-size: 14px; font-weight: 650; margin: 16px 0 6px; }
    input { border: 1px solid #dfe5df; border-radius: 7px; font: inherit; min-height: 44px; padding: 9px 11px; width: 100%; }
    input:focus { border-color: #2e6d53; outline: 3px solid rgba(46,109,83,.13); }
    button { background: #2e6d53; border: 0; border-radius: 7px; color: white; cursor: pointer; font: inherit; font-weight: 650; margin-top: 22px; min-height: 45px; width: 100%; }
    button:hover { background: #245941; }
    .error { color: #b94c46; font-size: 14px; margin: 14px 0 0; }
  </style>
</head>
<body>
  <main>
    <h1>Ethereal Collections</h1>
    <p>Sign in to open your workspace.</p>
    <form action="/login" method="post">
      <label for="username">Username</label>
      <input id="username" name="username" autocomplete="username" required autofocus>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Sign in</button>
      ${errorMessage ? `<div class="error" role="alert">${errorMessage}</div>` : ""}
    </form>
  </main>
</body>
</html>`;

const sendLoginPage = (response, statusCode = 200) => {
  const page = renderLoginPage(statusCode === 401 ? "The username or password is incorrect." : "");
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  });
  response.end(page);
};

const loadConfig = () => {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  PROVIDERS.google.clientId = typeof config.googleClientId === "string" ? config.googleClientId.trim() : "";
  PROVIDERS.microsoft.clientId = typeof config.microsoftClientId === "string" ? config.microsoftClientId.trim() : "";
};

const runDpapi = (operation, input) => new Promise((resolve, reject) => {
  if (process.platform !== "win32") {
    reject(new Error("Secure cloud sign-in storage currently requires Windows DPAPI."));
    return;
  }
  const script = operation === "protect"
    ? "$value = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString -String $value -AsPlainText -Force; $secure | ConvertFrom-SecureString"
    : "$value = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString -String $value; $credential = New-Object System.Net.NetworkCredential('', $secure); [Console]::Out.Write($credential.Password)";
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", reject);
  child.on("close", (code) => {
    if (code !== 0) {
      reject(new Error(`Windows could not ${operation} the cloud sign-in token${stderr.trim() ? `: ${stderr.trim()}` : "."}`));
      return;
    }
    resolve(stdout.trim());
  });
  child.stdin.end(input);
});

const readTokenStore = async () => {
  try {
    const saved = JSON.parse(await fsp.readFile(TOKEN_PATH, "utf8"));
    const storedTokens = saved && typeof saved === "object" ? saved : {};
    refreshTokens = {};
    for (const provider of Object.keys(PROVIDERS)) {
      if (typeof storedTokens[provider] === "string" && storedTokens[provider]) {
        refreshTokens[provider] = await runDpapi("unprotect", storedTokens[provider]);
      }
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      refreshTokens = {};
      return;
    }
    throw new Error(`Could not read the encrypted cloud sign-in store: ${error.message}`);
  }
};

const writeTokenStore = async () => {
  await fsp.mkdir(TOKEN_DIRECTORY, { recursive: true });
  const stored = {};
  for (const [provider, refreshToken] of Object.entries(refreshTokens)) {
    if (typeof refreshToken === "string" && refreshToken) {
      stored[provider] = await runDpapi("protect", refreshToken);
    }
  }
  const temporaryPath = `${TOKEN_PATH}.tmp`;
  await fsp.writeFile(temporaryPath, JSON.stringify(stored), { encoding: "utf8", mode: 0o600 });
  await fsp.rename(temporaryPath, TOKEN_PATH);
};

const providerStatus = (provider) => ({
  configured: Boolean(PROVIDERS[provider].clientId),
  connected: Boolean(refreshTokens[provider])
});

const responseJson = (response, statusCode, data) => {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(data));
};

const readJsonBody = (request) => new Promise((resolve, reject) => {
  let body = "";
  let bytes = 0;
  request.setEncoding("utf8");
  request.on("data", (chunk) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_BODY_BYTES) {
      reject(Object.assign(new Error("Sync data is larger than the 10 MB limit."), { statusCode: 413 }));
      request.destroy();
      return;
    }
    body += chunk;
  });
  request.on("end", () => {
    try {
      resolve(JSON.parse(body));
    } catch {
      reject(Object.assign(new Error("The sync request did not contain valid JSON."), { statusCode: 400 }));
    }
  });
  request.on("error", reject);
});

const readFormBody = (request) => new Promise((resolve, reject) => {
  let body = "";
  let bytes = 0;
  let tooLarge = false;
  request.setEncoding("utf8");
  request.on("data", (chunk) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 4096) {
      tooLarge = true;
      return;
    }
    if (!tooLarge) body += chunk;
  });
  request.on("end", () => {
    if (tooLarge) {
      reject(Object.assign(new Error("The sign-in form is too large."), { statusCode: 413 }));
      return;
    }
    resolve(new URLSearchParams(body));
  });
  request.on("error", reject);
});

const validateDocument = (document) => {
  if (!document || !Number.isFinite(document.modifiedAt) || document.modifiedAt < 0 ||
      !document.state || !Array.isArray(document.state.customers) ||
      !Array.isArray(document.state.purchases) || !Array.isArray(document.state.activities) ||
      !Array.isArray(document.state.recycleBin)) {
    throw Object.assign(new Error("Sync data is missing required customer, purchase, activity, or version fields."), { statusCode: 400 });
  }
  return {
    version: 1,
    modifiedAt: document.modifiedAt,
    state: {
      customers: document.state.customers,
      purchases: document.state.purchases,
      activities: document.state.activities,
      recycleBin: document.state.recycleBin
    }
  };
};

const hasRecords = (document) =>
  document.state.customers.length > 0 ||
  document.state.purchases.length > 0 ||
  document.state.activities.length > 0 ||
  document.state.recycleBin.length > 0;

const chooseNewestDocument = (localDocument, remoteDocuments) => {
  const candidates = remoteDocuments.map((entry) => ({ source: entry.provider, document: entry.document }));
  candidates.push({ source: "local", document: localDocument });
  candidates.sort((first, second) => {
    if (first.document.modifiedAt !== second.document.modifiedAt) return second.document.modifiedAt - first.document.modifiedAt;
    if (first.source === "local") return -1;
    if (second.source === "local") return 1;
    return first.source.localeCompare(second.source);
  });
  if (candidates.length > 1 && localDocument.modifiedAt === 0 && !hasRecords(localDocument) &&
      candidates.some((candidate) => candidate.source !== "local" && hasRecords(candidate.document))) {
    return candidates.find((candidate) => candidate.source !== "local" && hasRecords(candidate.document));
  }
  return candidates[0];
};

const parseApiResponse = async (response, label) => {
  if (!response.ok) {
    const body = await response.text();
    let detail = body;
    try {
      const parsed = JSON.parse(body);
      detail = parsed.error?.message || parsed.error_description || body;
    } catch {
      detail = body;
    }
    throw new Error(`${label} failed (${response.status}): ${detail.slice(0, 500)}`);
  }
  return response;
};

const oauthTokenRequest = async (provider, fields) => {
  const response = await fetch(PROVIDERS[provider].tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields)
  });
  await parseApiResponse(response, `${provider} sign-in`);
  return response.json();
};

const refreshAccessToken = async (provider) => {
  const cached = accessTokens.get(provider);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.value;
  const refreshToken = refreshTokens[provider];
  if (!refreshToken) throw new Error(`${provider} is not connected.`);
  const config = PROVIDERS[provider];
  const tokenData = await oauthTokenRequest(provider, {
    client_id: config.clientId,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: config.refreshScope
  });
  if (typeof tokenData.access_token !== "string" || !tokenData.access_token) {
    throw new Error(`${provider} did not return an access token.`);
  }
  if (typeof tokenData.refresh_token === "string" && tokenData.refresh_token) {
    refreshTokens[provider] = tokenData.refresh_token;
    await writeTokenStore();
  }
  const entry = { value: tokenData.access_token, expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000 };
  accessTokens.set(provider, entry);
  return entry.value;
};

const apiRequest = async (provider, url, options = {}) => {
  const accessToken = await refreshAccessToken(provider);
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  return parseApiResponse(response, provider);
};

const readGoogleDocument = async () => {
  const query = `name = '${SYNC_FILENAME}' and 'appDataFolder' in parents and trashed = false`;
  const listUrl = new URL("https://www.googleapis.com/drive/v3/files");
  listUrl.search = new URLSearchParams({ q: query, spaces: "appDataFolder", fields: "files(id,name,modifiedTime)" }).toString();
  const listResponse = await apiRequest("google", listUrl);
  const files = (await listResponse.json()).files || [];
  if (!files.length) return null;
  const file = files[0];
  const contentResponse = await apiRequest("google", `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`);
  let document;
  try {
    document = validateDocument(await contentResponse.json());
  } catch (error) {
    throw new Error(`The Google Drive sync copy could not be read: ${error.message}`);
  }
  return { provider: "google", id: file.id, document };
};

const listGoogleBackups = async () => {
  const query = `name contains 'EtherealCollections-previous-' and 'appDataFolder' in parents and trashed = false`;
  const listUrl = new URL("https://www.googleapis.com/drive/v3/files");
  listUrl.search = new URLSearchParams({
    q: query,
    spaces: "appDataFolder",
    orderBy: "modifiedTime desc",
    fields: "files(id,name,modifiedTime)"
  }).toString();
  const response = await apiRequest("google", listUrl);
  return (await response.json()).files || [];
};

const createGoogleFile = async (name, document) => {
  const boundary = `ethereal_${crypto.randomBytes(12).toString("hex")}`;
  const metadata = JSON.stringify({ name, parents: ["appDataFolder"], mimeType: "application/json" });
  const content = JSON.stringify(document);
  const multipart = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n`,
    `--${boundary}--`
  ].join("");
  const response = await apiRequest("google", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipart
  });
  return response.json();
};

const writeGoogleDocument = async (remote, document) => {
  if (!remote) {
    await createGoogleFile(SYNC_FILENAME, document);
    return;
  }
  await createGoogleFile(`EtherealCollections-previous-${Date.now()}.json`, remote.document);
  const response = await apiRequest("google", `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(remote.id)}?uploadType=media`, {
    method: "PATCH",
    body: JSON.stringify(document)
  });
  await response.arrayBuffer();
  const backups = await listGoogleBackups();
  for (const backup of backups.slice(5)) {
    await apiRequest("google", `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(backup.id)}`, { method: "DELETE" });
  }
};

const readMicrosoftDocument = async () => {
  const itemUrl = "https://graph.microsoft.com/v1.0/me/drive/special/approot:/EtherealCollections.json";
  let itemResponse;
  try {
    itemResponse = await apiRequest("microsoft", `${itemUrl}?$select=id,name,lastModifiedDateTime`);
  } catch (error) {
    if (error.message.includes("(404)")) return null;
    throw error;
  }
  const item = await itemResponse.json();
  const contentResponse = await apiRequest("microsoft", `${itemUrl}:/content`);
  let document;
  try {
    document = validateDocument(await contentResponse.json());
  } catch (error) {
    throw new Error(`The OneDrive sync copy could not be read: ${error.message}`);
  }
  return { provider: "microsoft", id: item.id, document };
};

const listMicrosoftBackups = async () => {
  const url = "https://graph.microsoft.com/v1.0/me/drive/special/approot/children?$select=id,name,lastModifiedDateTime&$top=100";
  const response = await apiRequest("microsoft", url);
  return (await response.json()).value || [];
};

const writeMicrosoftDocument = async (remote, document) => {
  if (remote) {
    const backupUrl = `https://graph.microsoft.com/v1.0/me/drive/special/approot:/EtherealCollections-previous-${Date.now()}.json:/content`;
    const backupResponse = await apiRequest("microsoft", backupUrl, { method: "PUT", body: JSON.stringify(remote.document) });
    await backupResponse.arrayBuffer();
  }
  const fileUrl = "https://graph.microsoft.com/v1.0/me/drive/special/approot:/EtherealCollections.json:/content";
  const uploadResponse = await apiRequest("microsoft", fileUrl, { method: "PUT", body: JSON.stringify(document) });
  await uploadResponse.arrayBuffer();
  const backups = (await listMicrosoftBackups())
    .filter((entry) => entry.name && entry.name.startsWith("EtherealCollections-previous-"))
    .sort((first, second) => String(second.lastModifiedDateTime).localeCompare(String(first.lastModifiedDateTime)));
  for (const backup of backups.slice(5)) {
    await apiRequest("microsoft", `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(backup.id)}`, { method: "DELETE" });
  }
};

const getRemoteDocuments = async () => {
  const connected = Object.keys(PROVIDERS).filter((provider) => refreshTokens[provider]);
  const entries = await Promise.all(connected.map((provider) =>
    provider === "google" ? readGoogleDocument() : readMicrosoftDocument()
  ));
  return entries.filter(Boolean);
};

const ensureRemoteDocument = async (provider, remote, document) => {
  const remoteText = remote ? JSON.stringify(remote.document) : "";
  if (remoteText === JSON.stringify(document)) return;
  if (provider === "google") await writeGoogleDocument(remote, document);
  else await writeMicrosoftDocument(remote, document);
};

const synchronize = async (requestData) => {
  const localDocument = validateDocument(requestData);
  const remoteDocuments = await getRemoteDocuments();
  const winner = chooseNewestDocument(localDocument, remoteDocuments);
  const selectedDocument = winner.document;
  await Promise.all(Object.keys(PROVIDERS)
    .filter((provider) => refreshTokens[provider])
    .map((provider) => ensureRemoteDocument(
      provider,
      remoteDocuments.find((entry) => entry.provider === provider) || null,
      selectedDocument
    )));
  return { document: selectedDocument, source: winner.source, providers: Object.fromEntries(Object.keys(PROVIDERS).map((provider) => [provider, providerStatus(provider)])) };
};

const queueSynchronize = (requestData) => {
  const task = syncQueue.then(() => synchronize(requestData));
  syncQueue = task.catch(() => {});
  return task;
};

const closeAuthorizationServers = () => {
  if (!activeAuthorization) return;
  clearTimeout(activeAuthorization.timeout);
  for (const server of activeAuthorization.servers) {
    server.close();
  }
  activeAuthorization = null;
};

const finishAuthorization = async (url, response) => {
  const pending = activeAuthorization;
  if (!pending) {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("No sign-in request is active.");
    return;
  }
  if (url.searchParams.get("state") !== pending.state) {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("The sign-in response could not be verified. Return to the app and try again.");
    closeAuthorizationServers();
    return;
  }
  const provider = pending.provider;
  const error = url.searchParams.get("error");
  if (error) {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Sign-in was not completed. You can close this tab and return to Ethereal Collections.");
    closeAuthorizationServers();
    return;
  }
  const code = url.searchParams.get("code");
  if (!code) {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("The sign-in response did not contain an authorization code.");
    closeAuthorizationServers();
    return;
  }
  try {
    const tokenData = await oauthTokenRequest(provider, {
      client_id: PROVIDERS[provider].clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier
    });
    const refreshToken = tokenData.refresh_token || refreshTokens[provider];
    if (!refreshToken) throw new Error("The provider did not issue a refresh token. Reconnect and approve offline access.");
    refreshTokens[provider] = refreshToken;
    await writeTokenStore();
    if (tokenData.access_token) {
      accessTokens.set(provider, {
        value: tokenData.access_token,
        expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000
      });
    }
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff"
    });
    response.end("<!doctype html><html><meta charset=\"utf-8\"><title>Connected</title><body><p>Connected. Return to Ethereal Collections to finish syncing.</p></body></html>");
  } catch (error) {
    console.error(`Could not complete ${provider} sign-in:`, error);
    response.writeHead(500, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" });
    response.end(`Sign-in could not be completed: ${error.message}`);
  } finally {
    closeAuthorizationServers();
  }
};

const beginAuthorization = async (provider) => {
  if (!PROVIDERS[provider] || !PROVIDERS[provider].clientId) {
    throw Object.assign(new Error(`${provider} OAuth client ID is not configured.`), { statusCode: 400 });
  }
  if (activeAuthorization) {
    throw Object.assign(new Error("A cloud sign-in is already in progress. Finish or close that sign-in first."), { statusCode: 409 });
  }
  const state = crypto.randomBytes(32).toString("base64url");
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const servers = [];
  let redirectUri = "";
  const callbackHandler = (request, response) => {
    const url = new URL(request.url, redirectUri || APP_ORIGIN);
    if (url.pathname !== "/") {
      response.writeHead(404);
      response.end();
      return;
    }
    void finishAuthorization(url, response);
  };
  const primaryServer = http.createServer(callbackHandler);
  try {
    await new Promise((resolve, reject) => {
      primaryServer.once("error", reject);
      primaryServer.listen(0, "127.0.0.1", () => {
        primaryServer.removeListener("error", reject);
        servers.push(primaryServer);
        resolve();
      });
    });
    const callbackPort = primaryServer.address().port;
    redirectUri = provider === "google" ? `http://127.0.0.1:${callbackPort}` : `http://localhost:${callbackPort}`;
    try {
      const ipv6Server = http.createServer(callbackHandler);
      await new Promise((resolve, reject) => {
        ipv6Server.once("error", reject);
        ipv6Server.listen(callbackPort, "::1", () => {
          ipv6Server.removeListener("error", reject);
          servers.push(ipv6Server);
          resolve();
        });
      });
    } catch (error) {
      if (error.code !== "EADDRINUSE" && error.code !== "EADDRNOTAVAIL") throw error;
    }
  } catch (error) {
    for (const server of servers) server.close();
    throw new Error(`Could not start the local sign-in callback: ${error.message}`);
  }
  activeAuthorization = {
    provider,
    state,
    verifier,
    redirectUri,
    servers,
    timeout: setTimeout(closeAuthorizationServers, 5 * 60 * 1000)
  };
  const config = PROVIDERS[provider];
  const authorizationUrl = new URL(config.authorizeUrl);
  authorizationUrl.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: config.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(provider === "google"
      ? { access_type: "offline", prompt: "consent" }
      : { response_mode: "query" })
  }).toString();
  return authorizationUrl.toString();
};

const serveStatic = async (request, response, pathname) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400);
    response.end();
    return;
  }
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  const resolvedPath = path.resolve(APP_ROOT, relativePath);
  if (!resolvedPath.startsWith(`${APP_ROOT}${path.sep}`) || relativePath.split(/[\\/]/).some((part) => part.startsWith("."))) {
    response.writeHead(404);
    response.end();
    return;
  }
  try {
    const stat = await fsp.stat(resolvedPath);
    if (!stat.isFile()) throw new Error("Not a file");
    const contentType = STATIC_TYPES[path.extname(resolvedPath).toLowerCase()] || "application/octet-stream";
    response.writeHead(200, {
      "Cache-Control": "no-cache",
      "Content-Length": stat.size,
      "Content-Type": contentType,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY"
    });
    fs.createReadStream(resolvedPath).pipe(response);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
};

const handleApi = async (request, response, url) => {
  if (url.pathname === "/api/cloud/status" && request.method === "GET") {
    responseJson(response, 200, {
      providers: Object.fromEntries(Object.keys(PROVIDERS).map((provider) => [provider, providerStatus(provider)]))
    });
    return;
  }
  if (request.method !== "POST" || request.headers.origin !== APP_ORIGIN) {
    responseJson(response, 403, { error: "Cloud requests must come from the local Ethereal Collections app." });
    return;
  }
  if (url.pathname === "/api/cloud/connect") {
    const body = await readJsonBody(request);
    const authorizationUrl = await beginAuthorization(body.provider);
    responseJson(response, 200, { authorizationUrl });
    return;
  }
  if (url.pathname === "/api/cloud/sync") {
    const result = await queueSynchronize(await readJsonBody(request));
    responseJson(response, 200, result);
    return;
  }
  responseJson(response, 404, { error: "Cloud endpoint not found." });
};

const handleLogin = async (request, response) => {
  if (request.headers.origin !== APP_ORIGIN ||
      !String(request.headers["content-type"] || "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    sendLoginPage(response, 403);
    return;
  }
  const form = await readFormBody(request);
  if (form.getAll("username").length !== 1 || form.getAll("password").length !== 1 ||
      !verifyCredentials(form.get("username"), form.get("password"))) {
    sendLoginPage(response, 401);
    return;
  }
  issueSession(response);
  response.writeHead(303, { "Cache-Control": "no-store", Location: "/" });
  response.end();
};

const openBrowser = () => {
  if (process.env.ETHEREAL_NO_BROWSER === "1") return;
  if (process.platform === "win32") {
    exec(`start "" "${APP_ORIGIN}/"`, (error) => {
      if (error) console.error("Could not open the browser automatically. Visit", `${APP_ORIGIN}/`);
    });
    return;
  }
  console.log(`Open ${APP_ORIGIN}/ in your browser.`);
};

const server = http.createServer(async (request, response) => {
  try {
    const host = request.headers.host;
    if (host !== `${APP_HOST}:${APP_PORT}`) {
      response.writeHead(403);
      response.end("Use the local app address.");
      return;
    }
    const url = new URL(request.url, APP_ORIGIN);
    if (url.pathname === "/login") {
      if (request.method === "GET" || request.method === "HEAD") {
        if (hasValidSession(request)) {
          response.writeHead(303, { "Cache-Control": "no-store", Location: "/" });
          response.end();
        } else {
          sendLoginPage(response);
        }
        return;
      }
      if (request.method === "POST") {
        await handleLogin(request, response);
        return;
      }
      response.writeHead(405, { Allow: "GET, HEAD, POST" });
      response.end();
      return;
    }
    if (!hasValidSession(request)) {
      if (url.pathname.startsWith("/api/")) {
        responseJson(response, 401, { error: "Sign in to use Ethereal Collections." });
      } else {
        response.writeHead(303, { "Cache-Control": "no-store", Location: "/login" });
        response.end();
      }
      return;
    }
    if (url.pathname === "/logout") {
      if (request.method !== "POST" || request.headers.origin !== APP_ORIGIN) {
        response.writeHead(403);
        response.end("Sign out must be requested from the local app.");
        return;
      }
      clearSession(request, response);
      response.writeHead(303, { "Cache-Control": "no-store", Location: "/login" });
      response.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }
    await serveStatic(request, response, url.pathname);
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    console.error("Local app request failed:", error.message);
    if (!response.headersSent) responseJson(response, statusCode, { error: error.message });
    else response.destroy(error);
  }
});

const start = async () => {
  loadConfig();
  await readTokenStore();
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Ethereal Collections is already running at ${APP_ORIGIN}/`);
      openBrowser();
      return;
    }
    console.error("Could not start the local app:", error);
    process.exitCode = 1;
  });
  server.listen(APP_PORT, APP_HOST, () => {
    console.log(`Ethereal Collections is available at ${APP_ORIGIN}/`);
    console.log("Keep this window open while using the app. Cloud sign-in is limited to this computer.");
    openBrowser();
  });
};

process.on("SIGINT", () => {
  if (shuttingDown) return;
  shuttingDown = true;
  closeAuthorizationServers();
  server.close(() => process.exit(0));
});

if (require.main === module) {
  start().catch((error) => {
    console.error("Could not initialize the local app:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { chooseNewestDocument, validateDocument, verifyCredentials };
