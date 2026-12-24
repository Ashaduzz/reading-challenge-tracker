// The site editor's sign-in worker (Cloudflare Workers, free plan).
//
// It serves the editor page (built into worker/public by
// scripts/build-editor.mjs) and a tiny API behind a GitHub sign-in:
//
//   GET  /login          sends you to GitHub to sign in (OAuth with PKCE)
//   GET  /callback       GitHub sends you back here; only the GitHub
//                        accounts in ALLOWED_GITHUB_IDS get a session
//   GET  /api/session    who is signed in
//   GET  /api/state      site-settings.json and the book list
//   PUT  /api/settings   checks and saves site-settings.json
//   POST /api/logout     ends the session
//
// How it stays safe:
//   - It is a GitHub App. Signing in only proves who you are: your GitHub
//     sign-in token is used once to read your account id, then revoked.
//   - Saving uses the app's own key, which GitHub limits to this one
//     repository's files, and the worker asks for a token that lasts an hour
//     and can only write contents. The only file it ever writes is
//     site-settings.json, after the same checks the site build runs.
//   - The session is a signed, HttpOnly, Secure, SameSite=Strict cookie that
//     lasts 8 hours. API calls also need an X-Editor header and a same-origin
//     request, which a page on another site can't send.
//   - Every page gets a strict Content Security Policy and can't be framed.
//
// Settings (wrangler.toml [vars]): GITHUB_APP_ID, GITHUB_APP_CLIENT_ID,
// ALLOWED_GITHUB_IDS (comma-separated numeric ids), REPO ("owner/name"),
// BRANCH, SITE_URL.
// Secrets: GITHUB_APP_CLIENT_SECRET, GITHUB_APP_PRIVATE_KEY (the .pem file),
// SESSION_SECRET (any long random text; changing it signs everyone out).

import { cleanSettings, formatSettings } from "../../scripts/site-settings.mjs";

const SETTINGS_PATH = "site-settings.json";
const BOOKS_PATH = "books.json";
const SESSION_COOKIE = "__Host-editor-session";
const LOGIN_COOKIE = "__Host-editor-login";
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_SECONDS = 10 * 60;
const MAX_BODY = 512 * 1024;
const UA = "ashads-books-editor";

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "X-Robots-Tag": "noindex, nofollow",
};

// ------------------------------------------------------------- small bits

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function utf8ToBase64(text) {
  let bin = "";
  for (const b of enc.encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ""));
  return dec.decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function timingSafeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

function withHeaders(response, extra = {}) {
  const res = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) res.headers.set(k, v);
  return res;
}

function json(body, status = 200, headers = {}) {
  return withHeaders(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    }),
    headers
  );
}

function redirect(location, cookies = []) {
  const res = new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  for (const c of cookies) res.headers.append("Set-Cookie", c);
  return withHeaders(res);
}

function cookie(name, value, maxAge, sameSite = "Strict") {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${sameSite}`;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i !== -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

// --------------------------------------------------------------- sessions

async function hmacKey(secret) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters.");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signSession(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function readSession(value, secret, allowed, now = Date.now()) {
  const [body, sig, extra] = String(value || "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload;
  try {
    payload = JSON.parse(dec.decode(fromB64url(body)));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== "number" || payload.exp * 1000 < now) return null;
  // Taking an id off the allow-list locks that account out at once.
  if (!allowed.has(String(payload.id))) return null;
  return { id: String(payload.id), login: String(payload.login || "") };
}

function allowedIds(env) {
  return new Set(
    String(env.ALLOWED_GITHUB_IDS || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d{1,12}$/.test(s))
  );
}

// ---------------------------------------------------------- GitHub App key

// GitHub hands out the app key as PKCS#1 ("BEGIN RSA PRIVATE KEY"); Web
// Crypto wants PKCS#8, which is the same key with a short header around it.
function derLength(n) {
  if (n < 0x80) return [n];
  const bytes = [];
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function pkcs1ToPkcs8(pkcs1) {
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLength(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...algorithm, ...octet];
  const head = [0x30, ...derLength(inner.length + pkcs1.length), ...inner];
  const out = new Uint8Array(head.length + pkcs1.length);
  out.set(head, 0);
  out.set(pkcs1, head.length);
  return out;
}

export async function importAppKey(pem) {
  const text = String(pem || "").replace(/\\n/g, "\n");
  const match = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/.exec(text);
  if (!match) throw new Error("GITHUB_APP_PRIVATE_KEY is not a PEM private key.");
  const der = Uint8Array.from(atob(match[2].replace(/\s/g, "")), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey(
    "pkcs8",
    match[1] ? pkcs1ToPkcs8(der) : der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

export async function appJwt(env, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 60;
  const header = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64url(enc.encode(JSON.stringify({ iat, exp: iat + 540, iss: String(env.GITHUB_APP_ID) })));
  const key = await importAppKey(env.GITHUB_APP_PRIVATE_KEY);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${header}.${claims}`)));
  return `${header}.${claims}.${b64url(sig)}`;
}

// ------------------------------------------------------------- GitHub API

async function github(path, { token, method = "GET", body, basic } = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": UA,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (basic) headers.Authorization = `Basic ${btoa(basic)}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(`https://api.github.com${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

let cachedToken = null;

// A one-hour token that can only write this repository's contents.
async function repoToken(env) {
  if (cachedToken && cachedToken.expires - Date.now() > 5 * 60 * 1000) return cachedToken.token;
  const jwt = await appJwt(env);
  const install = await github(`/repos/${env.REPO}/installation`, { token: jwt });
  if (!install.ok) throw new Error("The editor app isn’t installed on the site’s repository.");
  const repoName = env.REPO.split("/")[1];
  const minted = await github(`/app/installations/${install.data.id}/access_tokens`, {
    token: jwt,
    method: "POST",
    body: { repositories: [repoName], permissions: { contents: "write" } },
  });
  if (!minted.ok) throw new Error("GitHub wouldn’t give the editor a key for the repository.");
  cachedToken = { token: minted.data.token, expires: Date.parse(minted.data.expires_at) || Date.now() + 30 * 60 * 1000 };
  return cachedToken.token;
}

async function readRepoFile(env, token, path) {
  const res = await github(`/repos/${env.REPO}/contents/${path}?ref=${encodeURIComponent(env.BRANCH || "main")}`, { token });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Couldn’t read ${path} (GitHub ${res.status}).`);
  return { text: base64ToUtf8(res.data.content), sha: res.data.sha };
}

// Only what the editor shows or needs to match books.
export function summarizeBooks(raw) {
  return (Array.isArray(raw?.books) ? raw.books : [])
    .filter((b) => b && typeof b.title === "string" && b.title)
    .map((b) => ({
      title: b.title,
      author: typeof b.author === "string" ? b.author : "",
      status: b.status === "reading" ? "reading" : "read",
      date_finished: typeof b.date_finished === "string" ? b.date_finished : "",
      rating: typeof b.rating === "number" ? b.rating : null,
      review: typeof b.review === "string" ? b.review : "",
      review_source: b.review_source === "bookorbit" ? "bookorbit" : "",
      genre: Array.isArray(b.genre) ? b.genre.filter((g) => typeof g === "string") : [],
      reread: b.reread === true,
      rereads: (Array.isArray(b.rereads) ? b.rereads : [])
        .filter((r) => r && typeof r.date_finished === "string")
        .map((r) => ({
          date_finished: r.date_finished,
          read_id: Number.isInteger(r.bookorbit_read_id) ? r.bookorbit_read_id : null,
        })),
      goodreads_url: typeof b.goodreads_url === "string" ? b.goodreads_url : "",
    }));
}

// ----------------------------------------------------------------- routes

async function login(request, env) {
  const url = new URL(request.url);
  const state = randomToken();
  const verifier = randomToken(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
  const auth = new URL("https://github.com/login/oauth/authorize");
  auth.searchParams.set("client_id", env.GITHUB_APP_CLIENT_ID);
  auth.searchParams.set("redirect_uri", `${url.origin}/callback`);
  auth.searchParams.set("state", state);
  auth.searchParams.set("code_challenge", challenge);
  auth.searchParams.set("code_challenge_method", "S256");
  auth.searchParams.set("allow_signup", "false");
  // Lax so the cookie comes back on GitHub's redirect to /callback.
  return redirect(auth.href, [cookie(LOGIN_COOKIE, `${state}.${verifier}`, LOGIN_SECONDS, "Lax")]);
}

async function callback(request, env, ctx) {
  const url = new URL(request.url);
  const clear = cookie(LOGIN_COOKIE, "", 0, "Lax");
  const [state, verifier] = readCookie(request, LOGIN_COOKIE).split(".");
  const code = url.searchParams.get("code") || "";
  if (!state || !verifier || !code || !timingSafeEqual(state, url.searchParams.get("state") || "")) {
    return redirect("/?denied=1", [clear]);
  }

  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify({
      client_id: env.GITHUB_APP_CLIENT_ID,
      client_secret: env.GITHUB_APP_CLIENT_SECRET,
      code,
      redirect_uri: `${url.origin}/callback`,
      code_verifier: verifier,
    }),
  });
  const tokenData = await res.json().catch(() => ({}));
  const userToken = tokenData.access_token;
  if (!userToken) return redirect("/?denied=1", [clear]);

  const user = await github("/user", { token: userToken });
  // The sign-in token isn't needed any more, so it is revoked straight away.
  const revoke = github(`/applications/${env.GITHUB_APP_CLIENT_ID}/token`, {
    method: "DELETE",
    basic: `${env.GITHUB_APP_CLIENT_ID}:${env.GITHUB_APP_CLIENT_SECRET}`,
    body: { access_token: userToken },
  }).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(revoke);
  else await revoke;

  const id = String(user.data?.id || "");
  if (!user.ok || !allowedIds(env).has(id)) return redirect("/?denied=1", [clear]);

  const session = await signSession(
    { id, login: String(user.data.login || "").slice(0, 39), exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS },
    env.SESSION_SECRET
  );
  return redirect("/", [clear, cookie(SESSION_COOKIE, session, SESSION_SECONDS)]);
}

// API calls must come from the editor page itself.
function sameOriginCall(request) {
  if (request.headers.get("X-Editor") !== "1") return false;
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return false;
  return true;
}

async function api(request, env, path) {
  if (!sameOriginCall(request)) return json({ error: "Not allowed." }, 403);

  if (path === "/api/logout" && request.method === "POST") {
    return json({ ok: true }, 200, { "Set-Cookie": cookie(SESSION_COOKIE, "", 0) });
  }

  const who = await readSession(readCookie(request, SESSION_COOKIE), env.SESSION_SECRET, allowedIds(env));
  if (!who) return json({ error: "Please sign in." }, 401);

  if (path === "/api/session" && request.method === "GET") return json({ login: who.login });

  if (path === "/api/state" && request.method === "GET") {
    const token = await repoToken(env);
    const [settingsFile, booksFile] = await Promise.all([
      readRepoFile(env, token, SETTINGS_PATH),
      readRepoFile(env, token, BOOKS_PATH),
    ]);
    const { settings, warnings } = cleanSettings(settingsFile ? JSON.parse(settingsFile.text) : null);
    return json({
      settings,
      sha: settingsFile?.sha || null,
      books: summarizeBooks(booksFile ? JSON.parse(booksFile.text) : null),
      siteUrl: env.SITE_URL || "",
      warnings,
    });
  }

  if (path === "/api/settings" && request.method === "PUT") {
    if (!/^application\/json\b/.test(request.headers.get("Content-Type") || "")) return json({ error: "Send JSON." }, 415);
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "Those settings are too big to save." }, 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: "That wasn’t valid JSON." }, 400);
    }
    const sha = body?.sha;
    if (sha != null && !/^[0-9a-f]{40}$/.test(sha)) return json({ error: "Bad file version." }, 400);
    const { settings, warnings } = cleanSettings(body?.settings);
    const token = await repoToken(env);
    const res = await github(`/repos/${env.REPO}/contents/${SETTINGS_PATH}`, {
      token,
      method: "PUT",
      body: {
        message: `Update site settings from the editor (signed in as ${who.login})`,
        content: utf8ToBase64(formatSettings(settings)),
        branch: env.BRANCH || "main",
        ...(sha ? { sha } : {}),
      },
    });
    if (res.status === 409 || (res.status === 422 && /sha/i.test(res.data?.message || ""))) {
      return json({ error: "The settings were changed somewhere else. Reload to get the latest." }, 409);
    }
    if (!res.ok) return json({ error: `GitHub didn’t save it (${res.status}).` }, 502);
    return json({ sha: res.data.content?.sha || null, commitUrl: res.data.commit?.html_url || "", warnings });
  }

  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (url.protocol !== "https:" && url.hostname !== "localhost") {
        url.protocol = "https:";
        return redirect(url.href);
      }
      if (path === "/login" && request.method === "GET") return await login(request, env);
      if (path === "/callback" && request.method === "GET") return await callback(request, env, ctx);
      if (path.startsWith("/api/")) return await api(request, env, path);
      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Not allowed." }, 405);
      const asset = await env.ASSETS.fetch(request);
      return withHeaders(asset, { "Cache-Control": "no-cache" });
    } catch (err) {
      console.error(err?.stack || err);
      return json({ error: err?.message || "Something went wrong." }, 500);
    }
  },
};
