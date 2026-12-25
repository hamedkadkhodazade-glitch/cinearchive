const works = Array.isArray(window.cineArchiveWorks) ? window.cineArchiveWorks : [];
const API_URL = String(window.CINEARCHIVE_API_URL || "").replace(/\/+$/, "");
const search = document.querySelector("#search");
const sortControl = document.querySelector("#sort");
const yearControl = document.querySelector("#year-filter");
const SORT_PREFERENCE_KEY = "cinearchive.card-sort.v1";
try {
  const savedSort = localStorage.getItem(SORT_PREFERENCE_KEY);
  if (["year-desc", "added-desc", "relevance"].includes(savedSort)) sortControl.value = savedSort;
} catch (_) {}
const count = document.querySelector("#count");
const grid = document.querySelector("#films");
const categoryBar = document.querySelector("#categories");
const number = new Intl.NumberFormat("fa-IR");
const PROFILE_LIST_KEY = "cinearchive.customer-profiles.v1";
const ACTIVE_PROFILE_KEY = "cinearchive.active-customer.v1";
const submissions = new WeakMap();
function readLocalProfiles() {
  try {
    const value = JSON.parse(localStorage.getItem(PROFILE_LIST_KEY) || "[]");
    return Array.isArray(value) ? value.filter(function (profile) {
      return profile && /^[a-f0-9]{64}$/i.test(String(profile.token || ""))
        && typeof profile.name === "string";
    }).map(function (profile) {
      return {
        token: String(profile.token).toLowerCase(),
        name: profile.name.slice(0, 70),
        cart: Array.isArray(profile.cart) ? profile.cart : [],
        cartVersion: Number(profile.cartVersion || 0),
        requests: Array.isArray(profile.requests) ? profile.requests.slice(0, 50) : []
      };
    }) : [];
  } catch (_) { return []; }
}
function readActiveProfileToken() {
  try { return String(localStorage.getItem(ACTIVE_PROFILE_KEY) || "").toLowerCase(); }
  catch (_) { return ""; }
}
let customerProfiles = readLocalProfiles();
let activeProfile = customerProfiles.find(function (profile) {
  return profile.token === readActiveProfileToken();
}) || null;
const cart = new Map((activeProfile?.cart || []).filter(function (item) {
  return item && item.id !== undefined && item.id !== null;
}).map(function (item) { return [String(item.id), item]; }));
let cartSaveTimer = 0;
let cartSyncChain = Promise.resolve();
let activeCategory = "all";
let currentPage = 1;
const CARDS_PER_PAGE = 49;
const detailLoads = new Map();
const cardLoads = new Map();
const normalizedTitleCache = new WeakMap();
let renderRevision = 0;
let renderController = null;
let activeSeriesRequest = null;
const categoryNames = [
  ["all", "همهٔ آثار"], ["movies", "فیلم‌ها"], ["series", "سریال‌ها"], ["ongoing_series", "سریال‌های در حال انتشار"],
  ["foreign_movies", "فیلم‌های خارجی"], ["iranian_movies", "فیلم‌های ایرانی"],
  ["foreign_series", "سریال‌های خارجی"], ["iranian_series", "سریال‌های ایرانی"],
  ["animation", "انیمیشن"], ["documentary", "مستندها"]
];

function normalize(text) {
  return String(text || "").normalize("NFKC").toLowerCase()
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}
function aliases(item) {
  if (normalizedTitleCache.has(item)) return normalizedTitleCache.get(item);
  const value = (Array.isArray(item.search_titles) ? item.search_titles : [item.title, item.title_en, item.original_title])
    .map(normalize).filter(Boolean);
  normalizedTitleCache.set(item, value);
  return value;
}
function titleMatches(item, query) {
  if (!query) return true;
  const terms = query.split(" ").filter(Boolean);
  return aliases(item).some(function (title) {
    return title.includes(query) || terms.every(function (term) { return title.includes(term); });
  });
}
function relevanceScore(item, query) {
  if (!query) return 99;
  const titles = aliases(item);
  if (titles.some(function (title) { return title === query; })) return 0;
  if (titles.some(function (title) { return title.startsWith(query); })) return 1;
  if (titles.some(function (title) { return title.includes(query); })) return 2;
  return 3;
}
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function imageBox(item, className) {
  const box = el("div", className || "poster");
  if (item.image) {
    const img = document.createElement("img");
    img.alt = "پوستر " + item.title;
    img.loading = "lazy";
    img.decoding = "async";
    img.src = item.image;
    img.addEventListener("error", function () { box.textContent = "بدون پوستر"; }, { once: true });
    box.append(img);
  } else {
    box.textContent = "بدون پوستر";
  }
  return box;
}
function metaTags(item) {
  const meta = el("div", "meta");
  if (item.year) meta.append(el("span", "", String(item.year)));
  if (item.dub === "dubbed") meta.append(el("span", "", "دوبله"));
  else if (item.dub === "subtitle") meta.append(el("span", "", "زیرنویس"));
  if (item.kind === "series") meta.append(el("span", "", "سریال"));
  if (item.kind === "series" && item.release_status === "ongoing") meta.append(el("span", "", "در حال انتشار"));
  if (item.latest_episode) {
    const season = number.format(item.latest_episode.season);
    const episode = number.format(item.latest_episode.episode);
    meta.append(el("span", "", "فصل " + season + "، قسمت " + episode));
  }
  if (item.kind === "movie") meta.append(el("span", "", "فیلم"));
  return meta;
}
const REQUEST_STATUS_NAMES = {
  received: "درخواست ثبت شد", searching: "در حال بررسی", ready: "آماده", dispatched: "ارسال شد",
  unavailable: "قبلاً پیدا نشد", rejected: "بسته شد"
};
function requestState(item) {
  for (const request of activeProfile?.requests || []) {
    const found = (request.items || []).some(function (requested) {
      return requested.id !== undefined && String(requested.id) === String(item.id);
    });
    if (found) {
      const status = request.status || "received";
      return { status: status, label: REQUEST_STATUS_NAMES[status] || "قبلاً درخواست شده", blocked: ["received", "searching", "ready", "dispatched"].includes(status) };
    }
  }
  return null;
}
function requestLabel(item) {
  const state = requestState(item);
  if (state?.blocked) return state.label;
  if (state && ["unavailable", "rejected"].includes(state.status)) return "درخواست دوباره";
  if (item.kind === "series") return cart.has(String(item.id)) ? "ویرایش قسمت‌ها" : "درخواست";
  return cart.has(String(item.id)) ? "حذف از درخواست" : "درخواست";
}
function card(item) {
  const li = el("li", "film");
  const poster = imageBox(item);
  poster.addEventListener("click", function () { showDetail(item); });
  const body = el("div", "card-content");
  const title = el("button", "card-title", item.title);
  title.type = "button";
  title.addEventListener("click", function () { showDetail(item); });
  const summary = el("p", "summary", item.overview || "خلاصه‌ای برای این اثر ثبت نشده است.");
  const actions = el("div", "card-actions");
  const details = el("button", "secondary card-details", "جزئیات");
  details.type = "button";
  details.addEventListener("click", function () { showDetail(item); });
  const state = requestState(item);
  const request = el("button", (cart.has(String(item.id)) ? "secondary" : "accent") + " card-request", requestLabel(item));
  request.type = "button";
  request.dataset.workId = String(item.id);
  request.disabled = Boolean(state?.blocked);
  request.setAttribute("aria-label", requestLabel(item) + " «" + item.title + "»");
  if (state) request.title = "وضعیت درخواست: " + state.label;
  request.addEventListener("click", function () { requestWork(item); });
  actions.append(details, request);
  if (state) body.append(title, metaTags(item), summary, el("span", "request-state", "وضعیت درخواست: " + state.label), actions);
  else body.append(title, metaTags(item), summary, actions);
  li.append(poster, body);
  return li;
}
function yearNumber(value) {
  const western = String(value || "").replace(/[۰-۹]/g, function (digit) {
    return String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit));
  }).replace(/[٠-٩]/g, function (digit) {
    return String("٠١٢٣٤٥٦٧٨٩".indexOf(digit));
  });
  const match = western.match(/\d{4}/);
  return match ? Number(match[0]) : null;
}
function compareByYear(a, b, descending) {
  const yearA = yearNumber(a.year);
  const yearB = yearNumber(b.year);
  if (yearA === null && yearB !== null) return 1;
  if (yearB === null && yearA !== null) return -1;
  if (yearA !== null && yearB !== null && yearA !== yearB) return descending ? yearB - yearA : yearA - yearB;
  return String(a.title || "").localeCompare(String(b.title || ""), "fa");
}
function selectedWorks() {
  const q = normalize(search.value);
  const selectedYear = yearControl.value;
  const entries = works.filter(function (w) {
    const itemCategories = w.categories || [];
    const categoryOK = activeCategory === "all"
      || (activeCategory === "movies" && (itemCategories.includes("iranian_movies") || itemCategories.includes("foreign_movies")))
      || (activeCategory === "series" && (itemCategories.includes("iranian_series") || itemCategories.includes("foreign_series") || itemCategories.includes("ongoing_series")))
      || itemCategories.includes(activeCategory);
    const yearOK = !selectedYear || String(yearNumber(w.year) || "") === selectedYear;
    return categoryOK && yearOK && titleMatches(w, q);
  });
  const mode = sortControl.value;
  if (mode === "year-asc") entries.sort(function (a, b) { return compareByYear(a, b, false); });
  else if (mode === "title") entries.sort(function (a, b) { return String(a.title || "").localeCompare(String(b.title || ""), "fa"); });
  else if (mode === "year-desc") entries.sort(function (a, b) { return compareByYear(a, b, true); });
  else if (mode === "relevance" && q) entries.sort(function (a, b) {
    return relevanceScore(a, q) - relevanceScore(b, q)
      || String(b.added || "").localeCompare(String(a.added || ""))
      || String(a.title || "").localeCompare(String(b.title || ""), "fa");
  });
  else if (mode !== "added-desc" || q) entries.sort(function (a, b) {
    return String(b.added || "").localeCompare(String(a.added || "")) || String(a.title || "").localeCompare(String(b.title || ""), "fa");
  });
  return entries;
}
function loadCardFile(filename, signal) {
  if (cardLoads.has(filename)) return Promise.resolve(cardLoads.get(filename));
  const url = new URL(filename, document.baseURI);
  if (window.CINEARCHIVE_DATA_VERSION) url.searchParams.set("v", window.CINEARCHIVE_DATA_VERSION);
  if (location.protocol === "file:") {
    if (signal.aborted) { const stopped = new Error("توقف بارگذاری"); stopped.name = "AbortError"; return Promise.reject(stopped); }
    const script = document.createElement("script");
    const scriptUrl = new URL(filename.replace(/\.json$/, ".js"), document.baseURI);
    if (window.CINEARCHIVE_DATA_VERSION) scriptUrl.searchParams.set("v", window.CINEARCHIVE_DATA_VERSION);
    script.src = scriptUrl.href;
    return new Promise(function (resolve, reject) {
      let complete = false;
      const finish = function () {
        if (complete) return;
        complete = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        script.remove();
      };
      const abort = function () { finish(); const stopped = new Error("توقف بارگذاری"); stopped.name = "AbortError"; reject(stopped); };
      const timer = setTimeout(function () { finish(); reject(new Error("بارگذاری کارت طول کشید؛ دوباره تلاش کنید.")); }, 20000);
      signal.addEventListener("abort", abort, { once: true });
      script.onload = function () { finish(); const payload = window.cineArchiveCards || {}; cardLoads.set(filename, payload); resolve(payload); };
      script.onerror = function () { finish(); reject(new Error("بارگذاری بخشی از فهرست ناموفق بود.")); };
      document.head.appendChild(script);
    });
  }
  const controller = new AbortController();
  const abortCurrent = function () { controller.abort(); };
  signal.addEventListener("abort", abortCurrent, { once: true });
  const timer = setTimeout(function () { controller.abort(); }, 20000);
  return fetch(url.href, { signal: controller.signal, cache: "force-cache" }).then(function (response) {
    if (!response.ok) throw new Error("بارگذاری بخشی از فهرست ناموفق بود.");
    return response.json();
  }).then(function (payload) {
    cardLoads.set(filename, payload);
    return payload;
  }).catch(function (error) {
    if (signal.aborted) throw error;
    if (controller.signal.aborted) throw new Error("پاسخ فهرست دیر رسید؛ اتصال را بررسی و دوباره تلاش کنید.");
    throw error;
  }).finally(function () {
    clearTimeout(timer);
    signal.removeEventListener("abort", abortCurrent);
  });
}
async function render() {
  const retryButton = document.querySelector("#catalog-retry");
  if (retryButton) retryButton.hidden = true;
  const revision = ++renderRevision;
  if (renderController) renderController.abort();
  renderController = new AbortController();
  const signal = renderController.signal;
  const matches = selectedWorks();
  const totalPages = Math.max(1, Math.ceil(matches.length / CARDS_PER_PAGE));
  currentPage = Math.min(currentPage, totalPages);
  count.textContent = number.format(matches.length) + " اثر";
  const empty = document.querySelector("#empty");
  empty.hidden = matches.length > 0;
  grid.removeAttribute("aria-busy");
  if (!matches.length) {
    grid.replaceChildren();
    empty.textContent = search.value.trim()
      ? "برای «" + search.value.trim() + "» اثری پیدا نشد؛ عنوان فارسی، نام انگلیسی یا شکل کوتاه‌تری را امتحان کنید."
      : "در این دسته و سال اثری پیدا نشد؛ فیلتر سال یا دسته را تغییر دهید.";
  }
  const start = (currentPage - 1) * CARDS_PER_PAGE;
  const pageItems = matches.slice(start, start + CARDS_PER_PAGE);
  const pageStatus = document.querySelector("#page-status");
  pageStatus.textContent = "صفحهٔ " + number.format(currentPage) + " از " + number.format(totalPages);
  document.querySelector("#page-prev").disabled = currentPage <= 1;
  document.querySelector("#page-next").disabled = currentPage >= totalPages;
  document.querySelector("#pagination").hidden = matches.length <= CARDS_PER_PAGE;
  if (!pageItems.length) return;

  const files = [...new Set(pageItems.map(function (item) { return item.card_file; }).filter(Boolean))];
  grid.setAttribute("aria-busy", "true");
  grid.replaceChildren(el("li", "catalog-loading", "در حال بارگذاری کارت‌ها…"));
  pageStatus.textContent += " · در حال بارگذاری";
  try {
    const payloads = await Promise.all(files.map(function (file) { return loadCardFile(file, signal); }));
    if (revision !== renderRevision || signal.aborted) return;
    const lookup = new Map();
    payloads.forEach(function (payload) {
      Object.keys(payload || {}).forEach(function (id) { lookup.set(String(id), payload[id]); });
    });
    const batch = document.createDocumentFragment();
    for (const indexItem of pageItems) {
      const cardItem = lookup.get(String(indexItem.id));
      if (!cardItem) throw new Error("یکی از کارت‌های این صفحه در فهرست پیدا نشد.");
      batch.append(card(Object.assign({}, indexItem, cardItem)));
    }
    grid.replaceChildren(batch);
    grid.removeAttribute("aria-busy");
    pageStatus.textContent = "صفحهٔ " + number.format(currentPage) + " از " + number.format(totalPages);
    document.querySelector("#api-status").textContent = API_URL ? "درگاه آنلاین درخواست فعال است" : "ثبت آنلاین هنوز تنظیم نشده";
    const retry = document.querySelector("#catalog-retry");
    if (retry) retry.hidden = true;
  } catch (error) {
    if (error.name === "AbortError" || revision !== renderRevision) return;
    grid.removeAttribute("aria-busy");
    document.querySelector("#api-status").textContent = "بارگذاری کارت‌ها ناموفق بود؛ اتصال را بررسی کنید و دوباره تلاش کنید.";
    const retry = document.querySelector("#catalog-retry");
    if (retry) { retry.hidden = false; retry.onclick = function () { retry.hidden = true; render(); }; }
  }
}
function populateYears() {
  const years = [...new Set(works.map(function (item) { return yearNumber(item.year); }).filter(Boolean))]
    .sort(function (a, b) { return b - a; });
  years.forEach(function (year) {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = number.format(year);
    yearControl.append(option);
  });
}
function changePage(delta) {
  currentPage += delta;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function categories() {
  categoryBar.replaceChildren();
  for (const pair of categoryNames) {
    const b = el("button", activeCategory === pair[0] ? "active" : "", pair[1]);
    b.type = "button";
    b.addEventListener("click", function () { activeCategory = pair[0]; currentPage = 1; categories(); render(); });
    categoryBar.append(b);
  }
}
function setStatus(node, message, ok) {
  node.className = ok ? "message-ok" : "message-error";
  node.textContent = message;
}
function announce(message, ok) {
  setStatus(document.querySelector("#selection-message"), message, ok);
}
function api(path, options, timeoutMs = 20000) {
  if (!API_URL) return Promise.reject(new Error("ثبت آنلاین درخواست هنوز برای این فهرست پیکربندی نشده است."));
  const init = Object.assign({ headers: {} }, options || {});
  init.headers = Object.assign({ "Content-Type": "application/json" }, init.headers || {});
  if (activeProfile?.token) init.headers.Authorization = "Bearer " + activeProfile.token;
  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, timeoutMs);
  init.signal = controller.signal;
  return fetch(API_URL + path, init).then(function (response) {
    return response.json().catch(function () { return {}; }).then(function (data) {
      if (!response.ok) throw new Error(data.error || "ارتباط با سامانه درخواست برقرار نشد.");
      return data;
    });
  }).catch(function (error) {
    if (error.name === "AbortError") {
      const timedOut = new Error("پاسخ سرور طول کشید؛ دوباره تلاش کنید.");
      timedOut.retryable = true;
      throw timedOut;
    }
    throw error;
  }).finally(function () { clearTimeout(timeout); });
}
const PENDING_SUBMISSION_KEY = "cinearchive.pending-submission.v1";
function readPendingSubmission(fingerprint) {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_SUBMISSION_KEY) || "null");
    if (saved?.fingerprint === fingerprint && Date.now() - saved.at < 86400000) return saved.id || "";
  } catch (_) {}
  return "";
}
function savePendingSubmission(fingerprint, id) {
  try { localStorage.setItem(PENDING_SUBMISSION_KEY, JSON.stringify({ fingerprint, id, at: Date.now() })); } catch (_) {}
}
function clearPendingSubmission(fingerprint) {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_SUBMISSION_KEY) || "null");
    if (saved?.fingerprint === fingerprint) localStorage.removeItem(PENDING_SUBMISSION_KEY);
  } catch (_) {}
}
async function submitRequest(form, data, message, done = () => {}) {
  const previous = submissions.get(form);
  if (previous?.pending) return;
  const button = form.querySelector('button[type="submit"]');
  const fingerprint = JSON.stringify(data);
  const id = previous?.fingerprint === fingerprint ? previous.id : (readPendingSubmission(fingerprint) || globalThis.crypto?.randomUUID?.() || "");
  savePendingSubmission(fingerprint, id);
  submissions.set(form, { fingerprint, id, pending: true });
  button.disabled = true;
  setStatus(message, "در حال ثبت درخواست…", true);
  try {
    const payload = { method: "POST", body: JSON.stringify({ ...data, submission_id: id }) };
    let result;
    try {
      result = await api("/api/requests", payload, 30000);
    } catch (error) {
      if (!error.retryable) throw error;
      setStatus(message, "پاسخ دیر رسید؛ نتیجهٔ همین درخواست دوباره بررسی می‌شود…", true);
      result = await api("/api/requests", payload, 30000);
    }
    const tracking = el("bdi", "", result.tracking_code || result.code);
    tracking.dir = "ltr";
    setStatus(message, "درخواست ثبت شد. کد پیگیری را نگه دارید: ", true);
    message.append(tracking);
    submissions.delete(form);
    clearPendingSubmission(fingerprint);
    done();
    refreshCustomerHistory();
    form.reset();
  } catch (error) {
    submissions.set(form, { fingerprint, id, pending: false });
    setStatus(message, error.message, false);
  } finally {
    button.disabled = false;
  }
}
function setCartCount() {
  document.querySelector("#cart-count").textContent = number.format(cart.size);
}
function saveLocalProfiles() {
  try {
    const saved = customerProfiles.map(function (profile) {
      return {
        token: profile.token,
        name: profile.name,
        cart: Array.from((profile.token === activeProfile?.token ? cart : new Map(
          (profile.cart || []).filter(function (item) { return item && item.id !== undefined; })
            .map(function (item) { return [String(item.id), item]; })
        )).values()),
        cartVersion: Number(profile.cartVersion || 0),
        requests: Array.isArray(profile.requests) ? profile.requests.slice(0, 50) : []
      };
    });
    localStorage.setItem(PROFILE_LIST_KEY, JSON.stringify(saved));
    if (activeProfile) localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfile.token);
  } catch (_) {
    const status = document.querySelector("#customer-message");
    if (status) setStatus(status, "مرورگر اجازهٔ ذخیره‌سازی محلی را نداد؛ فهرست موقت فقط تا زمان بازبودن صفحه باقی می‌ماند.", false);
  }
}
function newCustomerToken() {
  const bytes = new Uint8Array(32);
  if (!globalThis.crypto?.getRandomValues) throw new Error("مرورگر امن برای ساخت پروفایل در دسترس نیست.");
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes).map(function (value) { return value.toString(16).padStart(2, "0"); }).join("");
}
function setProfileLabel() {
  const button = document.querySelector("#customer-open");
  const label = document.querySelector("#customer-open-label");
  if (activeProfile) {
    label.textContent = activeProfile.name;
    button.setAttribute("aria-label", "پروفایل مشتری: " + activeProfile.name);
    document.querySelector("#request-customer").textContent = "درخواست با نام «" + activeProfile.name + "» ثبت می‌شود.";
    document.querySelector("#missing-customer").textContent = "درخواست با نام «" + activeProfile.name + "» ثبت می‌شود.";
  } else {
    label.textContent = "ورود مشتری";
    button.setAttribute("aria-label", "ورود به فهرست شخصی مشتری");
    document.querySelector("#request-customer").textContent = "";
    document.querySelector("#missing-customer").textContent = "";
  }
}
function applyCart(items) {
  cart.clear();
  (Array.isArray(items) ? items : []).forEach(function (item) {
    if (item && item.id !== undefined && item.id !== null) cart.set(String(item.id), item);
  });
  setCartCount();
  render();
}
function persistCart() {
  if (!activeProfile) return;
  activeProfile.cart = Array.from(cart.values());
  activeProfile.cartVersion = Math.max(Date.now(), Number(activeProfile.cartVersion || 0) + 1);
  saveLocalProfiles();
  if (!API_URL) return;
  const token = activeProfile.token;
  const version = activeProfile.cartVersion;
  const items = Array.from(cart.values());
  clearTimeout(cartSaveTimer);
  cartSaveTimer = setTimeout(function () {
    cartSyncChain = cartSyncChain.catch(function () {}).then(async function () {
      if (!activeProfile || activeProfile.token !== token) return;
      try {
        const result = await api("/api/customer/cart", {
          method: "PUT",
          body: JSON.stringify({ items: items, version: version })
        });
        if (result.cart_version > version && activeProfile?.token === token && activeProfile.cartVersion === version) {
          activeProfile.cartVersion = Number(result.cart_version);
          activeProfile.cart = result.cart || [];
          applyCart(activeProfile.cart);
          saveLocalProfiles();
        }
      } catch (_) {
        // Keep the local copy. The next visit will retry cloud synchronization.
      }
    });
  }, 160);
}
function setHistory(requests) {
  if (!activeProfile) return;
  activeProfile.requests = Array.isArray(requests) ? requests : [];
  saveLocalProfiles();
  renderCustomerHistory(activeProfile.requests);
  render();
}
function renderCustomerHistory(requests) {
  const section = document.querySelector("#customer-history-section");
  const target = document.querySelector("#customer-history");
  target.replaceChildren();
  if (!activeProfile) { section.hidden = true; return; }
  section.hidden = false;
  const statusNames = {
    received: "دریافت شد", searching: "در حال پیگیری", ready: "آماده",
    dispatched: "ارسال شد", unavailable: "فعلاً پیدا نشد", rejected: "بسته شد"
  };
  if (!requests || !requests.length) {
    target.append(el("p", "series-request-hint", "هنوز درخواستی با این پروفایل ثبت نشده است."));
    return;
  }
  for (const request of requests) {
    const row = el("article", "customer-history-row");
    const names = (request.items || []).map(function (item) {
      let title = item.title || "اثر";
      if (item.seasons?.length) {
        title += " · " + item.seasons.map(function (season) {
          return "فصل " + number.format(season.number) + ": " + (season.episodes || []).map(function (episode) {
            return number.format(episode);
          }).join("، ");
        }).join(" | ");
      }
      return title;
    });
    row.append(el("p", "", names.join("، ") || "درخواست اثر دیگر"));
    const date = request.created_at ? new Date(request.created_at).toLocaleDateString("fa-IR") : "";
    row.append(el("p", "", "وضعیت: " + (statusNames[request.status] || "دریافت شد") + (date ? " · " + date : "")));
    if (request.status_note) row.append(el("p", "", request.status_note));
    if (request.tracking_code) {
      const codeLine = el("p", "", "کد پیگیری: ");
      const code = el("bdi", "", request.tracking_code);
      code.dir = "ltr";
      codeLine.append(code);
      row.append(codeLine);
    }
    target.append(row);
  }
}
async function refreshCustomerHistory() {
  if (!activeProfile || !API_URL) return;
  const token = activeProfile.token;
  try {
    const result = await api("/api/customer/profile");
    if (activeProfile?.token === token) setHistory(result.requests || []);
  } catch (_) {}
}
function renderCustomerSwitchList() {
  const list = document.querySelector("#customer-switch-list");
  list.replaceChildren();
  customerProfiles.filter(function (profile) {
    return profile.token !== activeProfile?.token;
  }).forEach(function (profile) {
    const button = el("button", "secondary", "ادامه با " + profile.name);
    button.type = "button";
    button.addEventListener("click", function () { activateCustomer(profile, true); });
    list.append(button);
  });
}
function openCustomerDialog(firstVisit) {
  const dialog = document.querySelector("#customer-dialog");
  const first = Boolean(firstVisit || !activeProfile);
  document.querySelector("#customer-dialog-title").textContent = first ? "برای شروع، نامتان را وارد کنید." : "پروفایل مشتری";
  document.querySelector("#customer-welcome").textContent = first
    ? "نام را فقط یک بار وارد کنید. در همین مرورگر، فهرست درخواست‌ها و درخواست‌های ثبت‌شده برای مراجعهٔ بعدی نگه داشته می‌شوند؛ رمز و پیامک لازم نیست."
    : "مشتری فعلی: " + activeProfile.name + ". دفعهٔ بعد در همین مرورگر خودکار شناخته می‌شوید.";
  document.querySelector("#customer-close-form").hidden = first;
  document.querySelector("#customer-name-label").firstChild.textContent = first ? "نام شما " : "افزودن مشتری جدید ";
  document.querySelector("#customer-submit").textContent = first ? "ادامه" : "افزودن مشتری جدید";
  document.querySelector("#customer-form").reset();
  document.querySelector("#customer-message").textContent = "";
  renderCustomerSwitchList();
  renderCustomerHistory(activeProfile?.requests || []);
  if (!dialog.open) dialog.showModal();
}
function activateCustomer(profile, closeDialog) {
  activeProfile = profile;
  if (!customerProfiles.some(function (item) { return item.token === profile.token; })) customerProfiles.unshift(profile);
  try { localStorage.setItem(ACTIVE_PROFILE_KEY, profile.token); } catch (_) {}
  applyCart(profile.cart || []);
  setProfileLabel();
  saveLocalProfiles();
  renderCustomerSwitchList();
  if (closeDialog) document.querySelector("#customer-dialog").close();
  syncCustomer(profile);
}
async function syncCustomer(profile) {
  if (API_URL) {
    try {
      await api("/api/customer/profile", {
        method: "POST",
        body: JSON.stringify({ token: profile.token, name: profile.name })
      });
      const remote = await api("/api/customer/profile");
      if (activeProfile?.token !== profile.token) return;
      if (Number(remote.cart_version || 0) > Number(profile.cartVersion || 0)) {
        profile.cartVersion = Number(remote.cart_version);
        profile.cart = Array.isArray(remote.cart) ? remote.cart : [];
        applyCart(profile.cart);
        saveLocalProfiles();
      } else if (Number(profile.cartVersion || 0) > Number(remote.cart_version || 0)) {
        const queued = await api("/api/customer/cart", {
          method: "PUT",
          body: JSON.stringify({ items: profile.cart || [], version: profile.cartVersion })
        });
        if (!queued.saved && Number(queued.cart_version || 0) > profile.cartVersion) {
          profile.cartVersion = Number(queued.cart_version);
          profile.cart = queued.cart || [];
          applyCart(profile.cart);
          saveLocalProfiles();
        }
      }
      if (activeProfile?.token !== profile.token) return;
      profile.name = remote.name || profile.name;
      setHistory(remote.requests || []);
      setProfileLabel();
      document.querySelector("#api-status").textContent = "پروفایل و درخواست‌ها همگام شد";
    } catch (error) {
      document.querySelector("#api-status").textContent = "همگام‌سازی آنلاین در دسترس نیست؛ فهرست این دستگاه نگه داشته شد";
      const message = document.querySelector("#customer-message");
      if (message) setStatus(message, "فعلاً اتصال به فضای آنلاین برقرار نشد؛ اطلاعات این مرورگر نگه داشته شد و دوباره تلاش می‌کنیم.", false);
    }
  } else {
    document.querySelector("#api-status").textContent = "پروفایل فقط در همین مرورگر ذخیره می‌شود";
  }
}

function updateRequestButtons(id) {
  document.querySelectorAll(".card-request").forEach(function (button) {
    if (button.dataset.workId !== String(id)) return;
    const item = works.find(function (work) { return String(work.id) === String(id); });
    if (!item) return;
    const state = requestState(item);
    const label = requestLabel(item);
    button.textContent = label;
    button.disabled = Boolean(state?.blocked);
    button.setAttribute("aria-label", label + " «" + item.title + "»");
    button.classList.toggle("accent", !cart.has(String(item.id)) && !state?.blocked);
    button.classList.toggle("secondary", cart.has(String(item.id)) || Boolean(state?.blocked));
    if (state) button.title = "وضعیت درخواست: " + state.label;
    else button.removeAttribute("title");
  });
}
function requestWork(item) {
  const state = requestState(item);
  if (state?.blocked) {
    announce("«" + item.title + "» قبلاً درخواست شده است؛ وضعیت فعلی: " + state.label + ".", true);
    return;
  }
  if (item.kind === "series") {
    showSeriesRequest(item);
    return;
  }
  if (cart.has(String(item.id))) {
    cart.delete(String(item.id));
    announce("«" + item.title + "» از فهرست درخواست حذف شد.", true);
  } else {
    cart.set(String(item.id), { id: item.id, title: item.title, kind: item.kind, seasons: [] });
    announce("«" + item.title + "» به فهرست درخواست اضافه شد.", true);
  }
  setCartCount();
  updateRequestButtons(item.id);
  persistCart();
}
function fullItem(item) {
  if (!item.detail_file) return Promise.resolve(item);
  if (window.cineArchiveDetails?.[String(item.id)]) return Promise.resolve(window.cineArchiveDetails[String(item.id)]);
  if (!detailLoads.has(item.detail_file)) {
    detailLoads.set(item.detail_file, new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      const url = new URL(item.detail_file, document.baseURI);
      if (window.CINEARCHIVE_DATA_VERSION) url.searchParams.set("v", window.CINEARCHIVE_DATA_VERSION);
      script.src = url.href;
      script.onload = resolve;
      script.onerror = function () { detailLoads.delete(item.detail_file); reject(new Error("اطلاعات کامل این اثر بارگذاری نشد؛ دوباره تلاش کنید.")); };
      document.head.appendChild(script);
    }));
  }
  return detailLoads.get(item.detail_file).then(function () {
    return window.cineArchiveDetails?.[String(item.id)] || item;
  });
}
async function showDetail(item) {
  try { item = await fullItem(item); } catch (error) { announce(error.message, false); return; }
  const root = document.querySelector("#detail-content");
  root.replaceChildren();
  const head = el("div", "detail-head");
  head.append(imageBox(item));
  const text = el("div");
  text.append(el("h2", "", item.title), metaTags(item));
  text.append(el("p", "detail-overview", item.overview || "خلاصه‌ای برای این اثر ثبت نشده است."));
  head.append(text);
  root.append(head);
  document.querySelector("#detail-dialog").showModal();
}
function syncSeasonToggle(seasonNode) {
  const all = seasonNode.querySelector(".season-select-all input");
  const choices = Array.from(seasonNode.querySelectorAll(".episode-choice input"));
  const selected = choices.filter(function (input) { return input.checked; }).length;
  all.checked = choices.length > 0 && selected === choices.length;
  all.indeterminate = selected > 0 && selected < choices.length;
}
function syncGlobalToggle() {
  const all = Array.from(document.querySelectorAll("#series-request-content .episode-choice input"));
  const button = document.querySelector("#series-select-all");
  const every = all.length > 0 && all.every(function (input) { return input.checked; });
  button.textContent = every ? "لغو انتخاب همهٔ قسمت‌ها" : "انتخاب همهٔ قسمت‌ها";
  button.disabled = all.length === 0;
}
async function showSeriesRequest(item) {
  try { item = await fullItem(item); } catch (error) { announce(error.message, false); return; }
  activeSeriesRequest = item;
  const content = document.querySelector("#series-request-content");
  const message = document.querySelector("#series-request-message");
  const seasons = Array.isArray(item.seasons) ? item.seasons : [];
  const availableSeasons = seasons.map(function (season) {
    return Object.assign({}, season, {
      episodes: (Array.isArray(season.episodes) ? season.episodes : [])
        .filter(function (episode) { return episode && episode.available === true; })
    });
  }).filter(function (season) { return season.episodes.length > 0; });
  const existing = cart.get(item.id);
  const wholeSeriesSelected = Boolean(existing && existing.kind === "series" && !(existing.seasons || []).length);
  const chosen = new Map((existing?.seasons || []).map(function (season) {
    return [Number(season.number), new Set((season.episodes || []).map(Number))];
  }));
  content.replaceChildren();
  message.textContent = "";
  document.querySelector("#series-request-title").textContent = "درخواست سریال «" + item.title + "»";

  if (!availableSeasons.length) {
    content.append(el("p", "message-error", "در حال حاضر قسمتی از این سریال در آرشیو موجود نیست. می‌توانید درخواست کل سریال را ثبت کنید."));
  }
  for (const season of availableSeasons) {
    const seasonNumber = Number(season.number);
    const episodes = season.episodes;
    const group = el("fieldset", "episode-season");
    group.dataset.seasonNumber = String(seasonNumber);
    const seasonTitle = seasonNumber === -1 ? "بدون شمارهٔ فصل"
      : seasonNumber === 0 ? "قسمت‌های ویژه" : "فصل " + number.format(seasonNumber);
    group.append(el("legend", "", seasonTitle + " · " + number.format(episodes.length) + " قسمت"));
    const selectAllLabel = document.createElement("label");
    selectAllLabel.className = "episode-select-all season-select-all";
    const seasonAll = document.createElement("input");
    seasonAll.type = "checkbox";
    selectAllLabel.append(seasonAll, document.createTextNode("انتخاب همهٔ قسمت‌های این فصل"));
    group.append(selectAllLabel);
    const episodeList = el("div", "episode-picker");
    for (const episode of episodes) {
      const episodeNumber = Number(episode.number);
      const label = document.createElement("label");
      label.className = "episode-choice";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.episodeNumber = String(episodeNumber);
      checkbox.checked = wholeSeriesSelected || Boolean(chosen.get(seasonNumber)?.has(episodeNumber));
      const labelText = "قسمت " + number.format(episodeNumber);
      label.append(checkbox, document.createTextNode(labelText));
      checkbox.addEventListener("change", function () {
        syncSeasonToggle(group);
        syncGlobalToggle();
      });
      episodeList.append(label);
    }
    seasonAll.addEventListener("change", function () {
      episodeList.querySelectorAll(".episode-choice input").forEach(function (input) { input.checked = seasonAll.checked; });
      syncSeasonToggle(group);
      syncGlobalToggle();
    });
    group.append(episodeList);
    content.append(group);
    syncSeasonToggle(group);
  }
  const noEpisodes = !content.querySelector(".episode-choice input");
  document.querySelector("#series-request-save").disabled = noEpisodes;
  document.querySelector("#series-request-whole").disabled = false;
  syncGlobalToggle();
  document.querySelector("#series-request-dialog").showModal();
}
function saveSeriesSelection() {
  if (!activeSeriesRequest) return;
  const seasons = Array.from(document.querySelectorAll("#series-request-content .episode-season")).map(function (group) {
    const episodes = Array.from(group.querySelectorAll(".episode-choice input:checked"))
      .map(function (input) { return Number(input.dataset.episodeNumber); })
      .sort(function (a, b) { return a - b; });
    return { number: Number(group.dataset.seasonNumber), episodes: episodes };
  }).filter(function (season) { return season.episodes.length > 0; });
  if (!seasons.length) {
    setStatus(document.querySelector("#series-request-message"), "برای ثبت درخواست، دست‌کم یک قسمت را انتخاب کنید یا کل سریال را بخواهید.", false);
    return;
  }
  const item = activeSeriesRequest;
  if (requestState(item)?.blocked) { setStatus(document.querySelector("#series-request-message"), "این سریال قبلاً درخواست شده است.", false); return; }
  cart.set(String(item.id), { id: item.id, title: item.title, kind: "series", seasons: seasons });
  setCartCount();
  updateRequestButtons(item.id);
  persistCart();
  setStatus(document.querySelector("#series-request-message"), "قسمت‌های انتخاب‌شده به فهرست درخواست اضافه شدند.", true);
  announce("قسمت‌های «" + item.title + "» به فهرست درخواست اضافه شدند.", true);
}
function requestWholeSeries() {
  if (!activeSeriesRequest) return;
  const item = activeSeriesRequest;
  if (requestState(item)?.blocked) { setStatus(document.querySelector("#series-request-message"), "این سریال قبلاً درخواست شده است.", false); return; }
  cart.set(String(item.id), { id: item.id, title: item.title, kind: "series", seasons: [] });
  setCartCount();
  updateRequestButtons(item.id);
  persistCart();
  setStatus(document.querySelector("#series-request-message"), "درخواست کل سریال به فهرست اضافه شد.", true);
  announce("درخواست کل سریال «" + item.title + "» به فهرست درخواست اضافه شد.", true);
}
function openCart() {
  const list = document.querySelector("#request-items");
  list.replaceChildren();
  for (const item of cart.values()) {
    const row = el("div", "request-row");
    let selection = item.title;
    if (item.kind === "series") {
      if (item.seasons && item.seasons.length) {
        selection += " · " + item.seasons.map(function (season) {
          return "فصل " + number.format(season.number) + ": " + season.episodes.map(function (episode) { return number.format(episode); }).join("،");
        }).join(" | ");
      } else {
        selection += " · کل سریال";
      }
    }
    row.append(el("span", "", selection));
    const remove = el("button", "secondary", "حذف");
    remove.type = "button";
    remove.addEventListener("click", function () {
      cart.delete(item.id);
      setCartCount();
      updateRequestButtons(item.id);
      persistCart();
      openCart();
    });
    row.append(remove);
    list.append(row);
  }
  document.querySelector("#request-message").textContent = cart.size ? "" : "هنوز اثری به درخواست اضافه نکرده‌اید.";
  document.querySelector("#request-dialog").showModal();
}

document.querySelector("#series-select-all").addEventListener("click", function () {
  const inputs = Array.from(document.querySelectorAll("#series-request-content .episode-choice input"));
  const shouldCheck = !inputs.length || !inputs.every(function (input) { return input.checked; });
  inputs.forEach(function (input) { input.checked = shouldCheck; });
  document.querySelectorAll("#series-request-content .episode-season").forEach(syncSeasonToggle);
  syncGlobalToggle();
});
document.querySelector("#series-request-save").addEventListener("click", saveSeriesSelection);
document.querySelector("#series-request-whole").addEventListener("click", requestWholeSeries);
document.querySelector("#request-form").addEventListener("submit", function (event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#request-message");
  for (const [id, item] of Array.from(cart.entries())) {
    if (requestState(item)?.blocked) cart.delete(id);
  }
  setCartCount();
  if (!cart.size) { setStatus(message, "اثرهای این فهرست قبلاً درخواست شده‌اند؛ وضعیتشان روی کارت‌ها نمایش داده می‌شود.", false); persistCart(); return; }
  const data = Object.fromEntries(new FormData(form).entries());
  data.name = activeProfile?.name || "";
  data.type = "catalog";
  const requested = new Map(cart);
  data.items = Array.from(requested.values());
  submitRequest(form, data, message, function () {
    requested.forEach(function (item, id) { if (cart.get(id) === item) cart.delete(id); });
    setCartCount();
    requested.forEach(function (_, id) { updateRequestButtons(id); });
    persistCart();
  });
});
document.querySelector("#missing-form").addEventListener("submit", function (event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#missing-message");
  const data = Object.fromEntries(new FormData(form).entries());
  const item = { title: data.title, kind: data.kind, season: data.season ? Number(data.season) : null, episode: data.episode ? Number(data.episode) : null, audio: data.audio };
  submitRequest(form, { type: "missing", name: activeProfile?.name || "", note: data.note, items: [item] }, message);
});
document.querySelector("#tracking-form").addEventListener("submit", function (event) {
  event.preventDefault();
  const code = new FormData(event.currentTarget).get("code").trim();
  const message = document.querySelector("#tracking-message");
  api("/api/requests/" + encodeURIComponent(code)).then(function (result) {
    const names = { received: "دریافت شد", searching: "در حال پیگیری", ready: "آماده", dispatched: "ارسال شد", unavailable: "فعلاً پیدا نشد", rejected: "بسته شد" };
    setStatus(message, "وضعیت: " + (names[result.status] || result.status) + (result.status_note ? " · " + result.status_note : "") + (result.updated_at ? " · آخرین تغییر: " + new Date(result.updated_at).toLocaleString("fa-IR") : ""), true);
  }).catch(function (error) { setStatus(message, error.message, false); });
});
document.querySelector("#cart-open").addEventListener("click", openCart);
document.querySelector("#customer-open").addEventListener("click", function () { openCustomerDialog(false); });
document.querySelector("#customer-dialog").addEventListener("cancel", function (event) {
  if (!activeProfile) event.preventDefault();
});
document.querySelector("#customer-form").addEventListener("submit", async function (event) {
  event.preventDefault();
  const form = event.currentTarget;
  const name = String(new FormData(form).get("name") || "").trim().slice(0, 70);
  const message = document.querySelector("#customer-message");
  if (!name) { setStatus(message, "نامتان را وارد کنید.", false); return; }
  const button = document.querySelector("#customer-submit");
  button.disabled = true;
  try {
    const profile = {
      token: newCustomerToken(),
      name: name,
      cart: [],
      cartVersion: 0,
      requests: []
    };
    customerProfiles.unshift(profile);
    activateCustomer(profile, true);
  } catch (error) {
    setStatus(message, error.message || "ساخت پروفایل انجام نشد.", false);
  } finally { button.disabled = false; }
});
document.querySelector("#request-missing").addEventListener("click", function () { document.querySelector("#missing-dialog").showModal(); });
document.querySelector("#track-open").addEventListener("click", function () { document.querySelector("#tracking-dialog").showModal(); });
let searchTimer = 0;
search.addEventListener("input", function () {
  clearTimeout(searchTimer);
  currentPage = 1;
  if (renderController) renderController.abort();
  renderRevision++;
  searchTimer = setTimeout(function () { render(); }, 180);
});
sortControl.addEventListener("change", function () {
  currentPage = 1;
  try { localStorage.setItem(SORT_PREFERENCE_KEY, sortControl.value); } catch (_) {}
  render();
});
yearControl.addEventListener("change", function () { currentPage = 1; render(); });
document.querySelector("#page-prev").addEventListener("click", function () { changePage(-1); });
document.querySelector("#page-next").addEventListener("click", function () { changePage(1); });
populateYears();
categories();
render();
document.querySelector("#api-status").textContent = API_URL ? "درگاه آنلاین درخواست فعال است" : "ثبت آنلاین هنوز تنظیم نشده";
if (activeProfile) {
  activateCustomer(activeProfile, false);
} else {
  openCustomerDialog(true);
}
