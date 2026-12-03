"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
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

const serveStatic = async (response, pathname) => {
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
      response.writeHead(303, { "Cache-Control": "no-store", Location: "/login" });
      response.end();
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
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }
    await serveStatic(response, url.pathname);
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    console.error("Local app request failed:", error.message);
    if (!response.headersSent) {
      response.writeHead(statusCode, {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(error.message);
    } else {
      response.destroy(error);
    }
  }
});

const start = async () => {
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
    console.log("Keep this window open while using the app. Records are stored locally in your browser.");
    openBrowser();
  });
};

process.on("SIGINT", () => {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() => process.exit(0));
});

if (require.main === module) {
  start().catch((error) => {
    console.error("Could not initialize the local app:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { verifyCredentials };
