// Static-site mode (GitHub Pages and other free static hosts).
//
// There is no server in this mode. Instead the whole reading list lives in
// books.json, published next to index.html. This module replaces window.fetch
// for the app's API paths and answers them from that file, so the existing
// React components work unchanged as a read-only, public bookshelf.

const READ_ONLY_MESSAGE = "This bookshelf is read-only.";

let dataPromise = null;

function loadData(originalFetch) {
  if (!dataPromise) {
    const url = `${import.meta.env.BASE_URL}books.json`;
    dataPromise = originalFetch(url, { cache: "no-cache" })
      .then((res) => {
        if (!res.ok)
          throw new Error(`Could not load books.json (${res.status})`);
        return res.json();
      })
      .then(normalizeData);
  }
  return dataPromise;
}

function asBool(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function yearOf(dateText) {
  if (!dateText) return null;
  const year = Number(String(dateText).slice(0, 4));
  return Number.isInteger(year) ? year : null;
}

export function normalizeData(raw) {
  const currentYear = new Date().getFullYear();
  const owner = String(raw.owner || "me").trim();
  const books = (Array.isArray(raw.books) ? raw.books : [])
    .filter((b) => b && b.title && !asBool(b.private) && !asBool(b.is_private))
    .map((b, index) => {
      const status = String(b.status || "read").toLowerCase();
      const wantToRead = status === "want" || status === "want to read";
      const currentlyReading =
        !wantToRead && (status === "reading" || status === "currently reading");
      let genre = b.genre ?? b.genres ?? null;
      if (genre && !Array.isArray(genre)) genre = [genre];
      if (Array.isArray(genre) && genre.length === 0) genre = null;
      const year =
        Number(b.year) ||
        (currentlyReading ? yearOf(b.date_started) : null) ||
        (!currentlyReading && !wantToRead ? yearOf(b.date_finished) : null) ||
        currentYear;
      return {
        id: index + 1,
        user_id: 1,
        year,
        title: String(b.title),
        author: String(b.author || "Unknown"),
        date_finished:
          currentlyReading || wantToRead ? null : b.date_finished || null,
        rating: b.rating == null || b.rating === "" ? null : Number(b.rating),
        genre,
        notes: b.notes || null,
        cover_url: b.cover_url || b.cover || null,
        is_private: false,
        currently_reading: currentlyReading,
        want_to_read: wantToRead,
        date_started: b.date_started || null,
        page_count:
          b.page_count == null || b.page_count === ""
            ? null
            : Number(b.page_count),
        // Later entries in the file count as added more recently.
        _order: index,
        wtr_sort_order: wantToRead ? index : null,
        has_audiobook: asBool(b.has_audiobook || b.audiobook),
        reread: asBool(b.reread),
      };
    });

  const goals = {};
  for (const [year, goal] of Object.entries(raw.goals || {})) {
    const n = Number(goal);
    if (Number.isInteger(n) && n > 0) goals[Number(year)] = n;
  }

  return {
    owner,
    displayName: String(raw.name || raw.displayName || owner),
    goals,
    books,
  };
}

const isRead = (b) => !b.currently_reading && !b.want_to_read;

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function countGenres(books) {
  const counts = {};
  for (const book of books) {
    for (const g of book.genre || []) counts[g] = (counts[g] || 0) + 1;
  }
  return counts;
}

function stripInternal(book) {
  const { _order, ...rest } = book;
  return rest;
}

function attachDaysReading(books) {
  const today = new Date();
  const safeToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );
  return books.map((book) => {
    if (!book.date_started) return book;
    const started = new Date(`${book.date_started}T00:00:00`);
    const days = Math.floor((safeToday - started) / 86400000);
    return { ...book, days_reading: Math.max(0, days) };
  });
}

// Same wording as server/utils.js computeReadingPace.
function computeReadingPace(books, year) {
  const dated = books
    .map((b) => b.date_finished)
    .filter(Boolean)
    .map((d) => new Date(d))
    .sort((a, b) => a.getTime() - b.getTime());
  if (dated.length < 2) return null;
  const today = new Date();
  const first = dated[0];
  const last = year === today.getFullYear() ? today : dated[dated.length - 1];
  const spanDays = Math.floor((last - first) / 86400000);
  if (spanDays === 0) return null;
  const daysPerBook = spanDays / dated.length;
  if (daysPerBook < 14) {
    const n = Math.round(daysPerBook);
    return `1 book every ${n} day${n !== 1 ? "s" : ""}`;
  }
  if (daysPerBook < 60) {
    const weeks = daysPerBook / 7;
    return `1 book every ${weeks.toFixed(1)} week${weeks >= 1.5 ? "s" : ""}`;
  }
  const months = daysPerBook / 30.4;
  return `1 book every ${months.toFixed(1)} month${months >= 1.5 ? "s" : ""}`;
}

// Same logic as server/utils.js computePace.
function computePace(year, count, goal) {
  const pct = Math.min(100, Math.trunc((count / goal) * 100));
  const booksRemaining = Math.max(0, goal - count);
  const today = new Date();
  if (year !== today.getFullYear()) {
    return {
      pct,
      books_remaining: booksRemaining,
      is_current_year: false,
      message: null,
      sentiment: null,
    };
  }
  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year, 11, 31);
  const daysInYear = Math.floor((yearEnd - yearStart) / 86400000) + 1;
  const daysElapsed = Math.min(
    Math.floor((today - yearStart) / 86400000) + 1,
    daysInYear
  );
  const expectedByNow = Math.round((goal * daysElapsed) / daysInYear);
  const diff = count - expectedByNow;
  let message;
  let sentiment;
  if (count >= goal) {
    message = "Goal complete!";
    sentiment = "complete";
  } else if (diff > 0) {
    message = `${diff} book${diff !== 1 ? "s" : ""} ahead of schedule`;
    sentiment = "ahead";
  } else if (diff < 0) {
    const behind = Math.abs(diff);
    message = `${behind} book${behind !== 1 ? "s" : ""} behind schedule`;
    sentiment = "behind";
  } else {
    message = "Right on schedule!";
    sentiment = "on-track";
  }
  return {
    pct,
    books_remaining: booksRemaining,
    is_current_year: true,
    message,
    sentiment,
  };
}

export function buildYearPayload(data, year) {
  const inYear = data.books.filter((b) => b.year === year);

  // Oldest first, so the shelf reads left to right in the order the books were finished
  // (series appear book 1, 2, 3...). Undated books go last.
  const read = inYear.filter(isRead).sort((a, b) => {
    if (!a.date_finished !== !b.date_finished) return a.date_finished ? -1 : 1;
    if (a.date_finished !== b.date_finished)
      return a.date_finished < b.date_finished ? -1 : 1;
    return a._order - b._order;
  });

  const reading = inYear
    .filter((b) => b.currently_reading && !b.want_to_read)
    .sort((a, b) => {
      const sa = a.date_started || "";
      const sb = b.date_started || "";
      if (sa !== sb) return sa < sb ? 1 : -1;
      return b._order - a._order;
    });

  const want = inYear
    .filter((b) => b.want_to_read)
    .sort((a, b) => a._order - b._order);

  const currentYear = new Date().getFullYear();
  const years = [...new Set(data.books.map((b) => b.year))].sort(
    (a, b) => b - a
  );
  if (!years.includes(currentYear)) years.unshift(currentYear);

  const ratings = read.map((b) => b.rating).filter((r) => r != null);
  const stats = {
    count: read.length,
    avg_rating: average(ratings),
    total_pages: read.reduce((sum, b) => sum + (b.page_count || 0), 0),
    genres: Object.fromEntries(
      Object.entries(countGenres(read)).sort((a, b) => b[1] - a[1])
    ),
  };

  const goal = data.goals[year] || null;

  return {
    books: read.map(stripInternal),
    currently_reading: attachDaysReading(reading.map(stripInternal)),
    want_to_read: want.map(stripInternal),
    current_year: year,
    all_years: years,
    stats,
    genres: Object.keys(countGenres(data.books)).sort(),
    goal,
    pace: goal ? computePace(year, stats.count, goal) : null,
    reading_pace: computeReadingPace(read, year),
    is_authenticated: false,
    is_admin: false,
    app_user: data.displayName,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function handle(path, method, originalFetch) {
  if (method !== "GET") {
    return jsonResponse({ detail: READ_ONLY_MESSAGE }, 403);
  }

  if (path === "/auth/status") {
    return jsonResponse({
      authenticated: false,
      userId: null,
      username: null,
      isAdmin: false,
    });
  }

  const data = await loadData(originalFetch);

  if (path === "/api/app-settings") {
    return jsonResponse({ singleUserMode: true, adminUsername: data.owner });
  }

  const userYear = path.match(/^\/api\/u\/([^/]+)\/year\/(\d+)$/);
  if (userYear) {
    if (
      decodeURIComponent(userYear[1]).toLowerCase() !== data.owner.toLowerCase()
    ) {
      return jsonResponse({ detail: "User not found" }, 404);
    }
    return jsonResponse(buildYearPayload(data, Number(userYear[2])));
  }

  const ownYear = path.match(/^\/api\/year\/(\d+)$/);
  if (ownYear) {
    return jsonResponse(buildYearPayload(data, Number(ownYear[1])));
  }

  return jsonResponse({ detail: READ_ONLY_MESSAGE }, 403);
}

export function installStaticApi() {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      window.location.href
    );
    const isApi =
      url.origin === window.location.origin &&
      /^\/(api|auth|admin)(\/|$)/.test(url.pathname);
    if (!isApi) return originalFetch(input, init);
    const method = String(
      init.method || (typeof input === "string" ? "GET" : input.method) || "GET"
    ).toUpperCase();
    return handle(url.pathname, method, originalFetch).catch((error) =>
      jsonResponse({ detail: error.message || "Failed to load books." }, 500)
    );
  };
}
