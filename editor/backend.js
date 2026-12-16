// Talks to the sign-in worker (worker/src/index.js), which serves this
// editor, signs you in with GitHub and saves site-settings.json with its own
// narrow key. The browser never holds a GitHub key: the only thing it keeps
// is the worker's session cookie, which scripts can't read.

export class SaveConflict extends Error {}
export class SignedOut extends Error {}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    // The worker refuses API calls without this header, which a form or link
    // on another site can't send.
    headers: { Accept: "application/json", "X-Editor": "1", ...(options.headers || {}) },
  });
  if (res.status === 401) throw new SignedOut("Signed out");
  if (res.status === 409) throw new SaveConflict("Changed elsewhere");
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The editor’s server answered ${res.status}.`);
  return body;
}

export async function session() {
  try {
    const { login } = await api("/api/session");
    return { login };
  } catch (err) {
    if (err instanceof SignedOut) return null;
    throw err;
  }
}

export function signIn() {
  location.assign("/login");
}

export async function signOut() {
  await api("/api/logout", { method: "POST" }).catch(() => {});
}

// { settings, sha, books, warnings }
export function load() {
  return api("/api/state");
}

// { sha, commitUrl, warnings }
export function save(settings, sha) {
  return api("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings, sha }),
  });
}
