import assert from "node:assert/strict";
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";

import worker, { appJwt, importAppKey, readSession, signSession, summarizeBooks } from "../worker/src/index.js";
import { defaultSettings, formatSettings } from "./site-settings.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS1 = privateKey.export({ type: "pkcs1", format: "pem" });
const PKCS8 = privateKey.export({ type: "pkcs8", format: "pem" });

const env = {
  REPO: "Owner/site",
  BRANCH: "main",
  SITE_URL: "https://example.site",
  ALLOWED_GITHUB_IDS: "111, 222",
  GITHUB_APP_ID: "999",
  GITHUB_APP_CLIENT_ID: "Iv1.client",
  GITHUB_APP_CLIENT_SECRET: "client-secret",
  GITHUB_APP_PRIVATE_KEY: PKCS1,
  SESSION_SECRET: "s".repeat(40),
  ASSETS: { fetch: async () => new Response("<!doctype html>editor", { headers: { "Content-Type": "text/html" } }) },
};

const ORIGIN = "https://editor.example.workers.dev";

// Fake GitHub: records calls, answers from a table of handlers.
function fakeGitHub(handlers) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const call = { url, method: init.method || "GET", headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    for (const [pattern, handler] of handlers) {
      if (pattern.test(`${call.method} ${url}`)) {
        const [status, body] = await handler(call);
        return new Response(status === 204 ? null : JSON.stringify(body), { status });
      }
    }
    throw new Error(`Unexpected fetch ${call.method} ${url}`);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

function req(path, { method = "GET", headers = {}, body, session } = {}) {
  const h = new Headers(headers);
  if (session) h.append("Cookie", `__Host-editor-session=${session}`);
  return new Request(`${ORIGIN}${path}`, { method, headers: h, body });
}

const apiHeaders = { "X-Editor": "1", "Sec-Fetch-Site": "same-origin", Origin: ORIGIN };

async function sessionFor(id, login = "joy") {
  return signSession({ id, login, exp: Math.floor(Date.now() / 1000) + 3600 }, env.SESSION_SECRET);
}

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");

const repoHandlers = (extra = []) => [
  [/GET https:\/\/api\.github\.com\/repos\/Owner\/site\/installation$/, () => [200, { id: 42 }]],
  [/POST https:\/\/api\.github\.com\/app\/installations\/42\/access_tokens$/, () => [201, { token: "ghs_repo", expires_at: new Date(Date.now() + 3600e3).toISOString() }]],
  ...extra,
];

test("sessions: signed, expiring, and tied to the allow-list", async () => {
  const allowed = new Set(["111"]);
  const good = await sessionFor("111");
  assert.deepEqual(await readSession(good, env.SESSION_SECRET, allowed), { id: "111", login: "joy" });
  assert.equal(await readSession(good, "x".repeat(40), allowed), null);
  assert.equal(await readSession(`${good}x`, env.SESSION_SECRET, allowed), null);
  const [body, sig] = good.split(".");
  const forged = Buffer.from(JSON.stringify({ id: "333", login: "x", exp: 9e9 })).toString("base64url");
  assert.equal(await readSession(`${forged}.${sig}`, env.SESSION_SECRET, new Set(["333"])), null);
  assert.equal(await readSession(good, env.SESSION_SECRET, new Set(["222"])), null);
  const old = await signSession({ id: "111", login: "joy", exp: 1 }, env.SESSION_SECRET);
  assert.equal(await readSession(old, env.SESSION_SECRET, allowed), null);
  assert.equal(await readSession(`${body}.${sig}.x`, env.SESSION_SECRET, allowed), null);
  await assert.rejects(signSession({}, "short"));
});

test("the GitHub App key works in PKCS#1 and PKCS#8 form and signs valid JWTs", async () => {
  await importAppKey(PKCS8);
  await importAppKey(PKCS1.replace(/\n/g, "\\n"));
  const jwt = await appJwt(env, Date.parse("2026-12-16T00:00:00Z"));
  const [h, c, s] = jwt.split(".");
  const verify = createVerify("RSA-SHA256");
  verify.update(`${h}.${c}`);
  assert.ok(verify.verify(createPublicKey(privateKey), Buffer.from(s, "base64url")));
  const claims = JSON.parse(Buffer.from(c, "base64url"));
  assert.equal(claims.iss, "999");
  assert.equal(claims.exp - claims.iat, 540);
  await assert.rejects(importAppKey("not a key"));
});

test("API calls need the editor header, the same origin and a session", async () => {
  const session = await sessionFor("111");
  let res = await worker.fetch(req("/api/session", { session }), env);
  assert.equal(res.status, 403);
  res = await worker.fetch(req("/api/session", { session, headers: { ...apiHeaders, "Sec-Fetch-Site": "cross-site" } }), env);
  assert.equal(res.status, 403);
  res = await worker.fetch(req("/api/session", { session, headers: { ...apiHeaders, Origin: "https://evil.example" } }), env);
  assert.equal(res.status, 403);
  res = await worker.fetch(req("/api/session", { headers: apiHeaders }), env);
  assert.equal(res.status, 401);
  res = await worker.fetch(req("/api/session", { session, headers: apiHeaders }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { login: "joy" });
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

test("sign-in: state and PKCE checked, only allowed accounts get a session, GitHub token revoked", async () => {
  const start = await worker.fetch(req("/login"), env);
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get("Location"));
  assert.equal(to.origin + to.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(to.searchParams.get("client_id"), "Iv1.client");
  assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(to.searchParams.get("redirect_uri"), `${ORIGIN}/callback`);
  const loginCookie = start.headers.get("Set-Cookie");
  assert.match(loginCookie, /^__Host-editor-login=[^;]+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
  const value = loginCookie.split(";")[0].split("=")[1];
  const state = to.searchParams.get("state");

  // Wrong state: no token exchange at all.
  let gh = fakeGitHub([]);
  let res = await worker.fetch(req(`/callback?code=abc&state=nope`, { headers: { Cookie: `__Host-editor-login=${value}` } }), env);
  gh.restore();
  assert.equal(res.headers.get("Location"), "/?denied=1");
  assert.equal(gh.calls.length, 0);

  for (const [id, allowed] of [[111, true], [333, false]]) {
    gh = fakeGitHub([
      [/POST https:\/\/github\.com\/login\/oauth\/access_token$/, (c) => {
        assert.equal(c.body.code, "abc");
        assert.equal(c.body.code_verifier, value.split(".")[1]);
        assert.equal(c.body.client_secret, "client-secret");
        return [200, { access_token: "ghu_user" }];
      }],
      [/GET https:\/\/api\.github\.com\/user$/, () => [200, { id, login: `user${id}` }]],
      [/DELETE https:\/\/api\.github\.com\/applications\/Iv1\.client\/token$/, (c) => {
        assert.equal(c.body.access_token, "ghu_user");
        return [204];
      }],
    ]);
    res = await worker.fetch(req(`/callback?code=abc&state=${state}`, { headers: { Cookie: `__Host-editor-login=${value}` } }), env);
    gh.restore();
    assert.ok(gh.calls.some((c) => c.method === "DELETE"), "user token revoked");
    const cookies = res.headers.getSetCookie();
    if (allowed) {
      assert.equal(res.headers.get("Location"), "/");
      const session = cookies.find((c) => c.startsWith("__Host-editor-session="));
      assert.match(session, /HttpOnly; Secure; SameSite=Strict$/);
      const who = await readSession(session.split(";")[0].split("=")[1], env.SESSION_SECRET, new Set(["111"]));
      assert.equal(who.login, "user111");
    } else {
      assert.equal(res.headers.get("Location"), "/?denied=1");
      assert.ok(!cookies.some((c) => c.startsWith("__Host-editor-session=")));
    }
  }
});

test("loading state uses the app's repo token and sends only book summaries", async () => {
  const session = await sessionFor("222");
  const books = { books: [{ title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-01-01", rating: 4, bookorbit_id: 9, cover_file: "x", review: "Good." }] };
  const gh = fakeGitHub(
    repoHandlers([
      [/GET .*contents\/site-settings\.json\?ref=main$/, (c) => {
        assert.equal(c.headers.Authorization, "Bearer ghs_repo");
        return [200, { content: b64(JSON.stringify({ theme: "ember" })), sha: "a".repeat(40) }];
      }],
      [/GET .*contents\/books\.json\?ref=main$/, () => [200, { content: b64(JSON.stringify(books)), sha: "b".repeat(40) }]],
    ])
  );
  const res = await worker.fetch(req("/api/state", { session, headers: apiHeaders }), env);
  gh.restore();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.settings.theme, "ember");
  assert.equal(data.sha, "a".repeat(40));
  assert.equal(data.siteUrl, "https://example.site");
  assert.deepEqual(data.books, summarizeBooks(books));
  assert.equal(data.books[0].cover_file, undefined);
  const mint = gh.calls.find((c) => c.url.endsWith("/access_tokens"));
  assert.deepEqual(mint.body, { repositories: ["site"], permissions: { contents: "write" } });
});

test("saving checks the settings and writes only site-settings.json", async () => {
  const session = await sessionFor("111");
  let saved;
  const gh = fakeGitHub(
    repoHandlers([
      [/PUT https:\/\/api\.github\.com\/repos\/Owner\/site\/contents\/site-settings\.json$/, (c) => {
        saved = c.body;
        if (c.body.sha === "c".repeat(40)) return [409, { message: "conflict" }];
        return [200, { content: { sha: "d".repeat(40) }, commit: { html_url: "https://github.com/Owner/site/commit/" + "e".repeat(40) } }];
      }],
    ])
  );
  const send = (body, extra = {}) =>
    worker.fetch(
      req("/api/settings", { method: "PUT", session, headers: { ...apiHeaders, "Content-Type": "application/json", ...extra }, body: JSON.stringify(body) }),
      env
    );
  let res = await send({ sha: "a".repeat(40), settings: { theme: "javascript:", evil: 1, goals: { 2027: 60 }, text: { title: "<b>Joy</b>" } } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.sha, "d".repeat(40));
  assert.ok(out.warnings.length >= 1);
  assert.equal(saved.branch, "main");
  assert.equal(saved.sha, "a".repeat(40));
  assert.match(saved.message, /signed in as joy/);
  const expected = { ...defaultSettings(), goals: { 2027: 60 }, text: { title: "<b>Joy</b>", tagline: "", about: "" } };
  assert.equal(Buffer.from(saved.content, "base64").toString("utf8"), formatSettings(expected));

  res = await send({ sha: "c".repeat(40), settings: {} });
  assert.equal(res.status, 409);
  res = await send({ sha: "../../x", settings: {} });
  assert.equal(res.status, 400);
  res = await send({ settings: {} }, { "Content-Type": "text/plain" });
  assert.equal(res.status, 415);
  gh.restore();
  assert.ok(gh.calls.every((c) => !/contents\/(?!site-settings\.json)/.test(c.url) || c.method === "GET"));
});

test("editor pages get strict security headers", async () => {
  const res = await worker.fetch(req("/"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  assert.match(res.headers.get("Content-Security-Policy"), /require-trusted-types-for 'script'/);
  assert.equal(res.headers.get("X-Frame-Options"), "DENY");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal((await worker.fetch(req("/", { method: "POST" }), env)).status, 405);
});
