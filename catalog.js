const works = Array.isArray(window.cineArchiveWorks) ? window.cineArchiveWorks : [];
const API_URL = String(window.CINEARCHIVE_API_URL || "").replace(/\/+$/, "");
const search = document.querySelector("#search");
const count = document.querySelector("#count");
const grid = document.querySelector("#films");
const categoryBar = document.querySelector("#categories");
const number = new Intl.NumberFormat("fa-IR");
const cart = new Map();
let activeCategory = "all";
let renderGeneration = 0;
const categoryNames = [
  ["all", "همهٔ آثار"], ["foreign_movies", "فیلم‌های خارجی"],
  ["iranian_movies", "فیلم‌های ایرانی"], ["foreign_series", "سریال‌های خارجی"],
  ["iranian_series", "سریال‌های ایرانی"], ["animation", "انیمیشن"],
  ["documentary", "مستندها"]
];

function normalize(text) {
  return String(text || "").normalize("NFKC").toLowerCase()
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[\s\u200C]+/g, " ").trim();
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
    img.loading = "lazy"; img.decoding = "async"; img.src = item.image;
    img.addEventListener("error", function () { box.textContent = "بدون پوستر"; }, { once: true });
    box.append(img);
  } else box.textContent = "بدون پوستر";
  return box;
}
function metaTags(item) {
  const meta = el("div", "meta");
  if (item.year) meta.append(el("span", "", String(item.year)));
  if (item.dub === "dubbed") meta.append(el("span", "", "دوبله"));
  else if (item.dub === "subtitle") meta.append(el("span", "", "زیرنویس"));
  if (item.kind === "series") meta.append(el("span", "", "سریال"));
  if (item.kind === "movie") meta.append(el("span", "", "فیلم"));
  return meta;
}
function card(item) {
  const li = el("li", "film");
  const poster = imageBox(item);
  poster.addEventListener("click", function () { showDetail(item); });
  const body = el("div", "card-content");
  const title = el("button", "card-title", item.title);
  title.type = "button"; title.addEventListener("click", function () { showDetail(item); });
  const summary = el("p", "summary", item.overview || "خلاصه‌ای برای این اثر ثبت نشده است.");
  const add = el("button", "accent card-request", cart.has(item.id) ? "افزوده‌شده به درخواست" : "جزئیات و درخواست");
  add.type = "button"; add.addEventListener("click", function () { showDetail(item); });
  body.append(title, metaTags(item), summary, add);
  li.append(poster, body);
  return li;
}
function selectedWorks() {
  const q = normalize(search.value);
  let entries = works.filter(function (w) {
    const categoryOK = activeCategory === "all" || (w.categories || []).includes(activeCategory);
    const titleOK = !q || normalize(w.title).includes(q);
    return categoryOK && titleOK;
  });
  const mode = document.querySelector("#sort").value;
  if (mode === "year-desc") entries.sort(function (a,b) { return Number(b.year || 0)-Number(a.year || 0) || a.title.localeCompare(b.title,"fa"); });
  else if (mode === "year-asc") entries.sort(function (a,b) { return Number(a.year || 0)-Number(b.year || 0) || a.title.localeCompare(b.title,"fa"); });
  else entries.sort(function (a,b) { return a.title.localeCompare(b.title,"fa"); });
  return entries;
}
function render() {
  const current = ++renderGeneration;
  const matches = selectedWorks();
  count.textContent = number.format(matches.length) + " اثر";
  document.querySelector("#empty").hidden = matches.length > 0;
  grid.replaceChildren();
  let offset = 0;
  function appendBatch() {
    if (current !== renderGeneration) return;
    const batch = document.createDocumentFragment();
    const end = Math.min(offset + 72, matches.length);
    for (; offset < end; offset++) batch.append(card(matches[offset]));
    grid.append(batch);
    if (offset < matches.length) requestAnimationFrame(appendBatch);
  }
  appendBatch();
}
function categories() {
  categoryBar.replaceChildren();
  for (const pair of categoryNames) {
    const b = el("button", activeCategory === pair[0] ? "active" : "", pair[1]);
    b.type = "button";
    b.addEventListener("click", function () { activeCategory = pair[0]; categories(); render(); });
    categoryBar.append(b);
  }
}
function setStatus(node, message, ok) {
  node.className = ok ? "message-ok" : "message-error";
  node.textContent = message;
}
function api(path, options) {
  if (!API_URL) return Promise.reject(new Error("ثبت آنلاین درخواست هنوز برای این فهرست پیکربندی نشده است."));
  const init = Object.assign({ headers: { "Content-Type": "application/json" } }, options || {});
  return fetch(API_URL + path, init).then(function (response) {
    return response.json().catch(function () { return {}; }).then(function (data) {
      if (!response.ok) throw new Error(data.error || "ارتباط با سامانه درخواست برقرار نشد.");
      return data;
    });
  });
}
function setCartCount() { document.querySelector("#cart-count").textContent = number.format(cart.size); }
function showDetail(item) {
  const root = document.querySelector("#detail-content");
  root.replaceChildren();
  const head = el("div", "detail-head");
  head.append(imageBox(item));
  const text = el("div");
  text.append(el("h2", "", item.title), metaTags(item));
  text.append(el("p", "detail-overview", item.overview || "خلاصه‌ای ثبت نشده است."));
  const add = el("button", "accent", cart.has(item.id) ? "حذف از درخواست‌ها" : "افزودن به درخواست‌ها");
  add.type = "button"; add.addEventListener("click", function () {
    if (cart.has(item.id)) { cart.delete(item.id); setCartCount(); add.textContent = "افزودن به درخواست‌ها"; }
    else if (item.kind !== "series") { cart.set(item.id, { id: item.id, title: item.title, kind: item.kind, seasons: [] }); setCartCount(); add.textContent = "حذف از درخواست‌ها"; }
    else add.textContent = "برای سریال، کل سریال یا فصل‌ها را انتخاب کنید.";
  });
  text.append(add);
  if (item.kind === "series") {
    const whole = el("button", "secondary", "درخواست کل سریال");
    whole.type = "button";
    whole.addEventListener("click", function () {
      cart.set(item.id, { id: item.id, title: item.title, kind: item.kind, seasons: [] });
      setCartCount(); add.textContent = "حذف از درخواست‌ها";
    });
    text.append(whole);
  }
  head.append(text); root.append(head);
  if (item.kind === "series") {
    const box = el("section", "season-list");
    box.append(el("h3", "", "انتخاب فصل و قسمت"));
    const chosen = new Map((cart.get(item.id)?.seasons || []).map(function (s) { return [s.number, new Set(s.episodes)]; }));
    const seasons = item.seasons || [];
    for (const season of seasons) {
      const row = el("div", "season-row");
      const label = el("span", "", "فصل " + number.format(season.number) + " — " + number.format((season.episodes || []).length) + " قسمت");
      const toggle = el("button", "secondary", chosen.has(season.number) ? "انتخاب فصل" : "انتخاب قسمت‌ها");
      toggle.type = "button";
      const episodes = el("div", "episode-picker");
      for (const ep of season.episodes || []) {
        const lab = document.createElement("label");
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.value = ep.number;
        cb.checked = chosen.has(season.number) && chosen.get(season.number).has(ep.number);
        if (ep.available) cb.disabled = false;
        lab.append(cb, document.createTextNode(" قسمت " + number.format(ep.number) + (ep.available ? "" : " · موجود نیست")));
        episodes.append(lab);
      }
      toggle.addEventListener("click", function () {
        const boxes = episodes.querySelectorAll('input[type="checkbox"]');
        const allChecked = Array.from(boxes).every(function (cb) { return cb.checked; });
        boxes.forEach(function (cb) { cb.checked = !allChecked; });
      });
      const save = el("button", "secondary", "ثبت انتخاب این فصل");
      save.type = "button"; save.addEventListener("click", function () {
        const nums = Array.from(episodes.querySelectorAll('input:checked')).map(function (cb) { return Number(cb.value); });
        if (nums.length) chosen.set(season.number, new Set(nums)); else chosen.delete(season.number);
        const serialized = Array.from(chosen, function (entry) { return { number: entry[0], episodes: Array.from(entry[1]).sort(function(a,b){return a-b;}) }; });
        if (serialized.length) cart.set(item.id, { id: item.id, title: item.title, kind: item.kind, seasons: serialized });
        else cart.delete(item.id);
        setCartCount(); add.textContent = cart.has(item.id) ? "حذف از درخواست‌ها" : "افزودن به درخواست‌ها";
        if (!serialized.length) add.textContent = "انتخاب فصل یا قسمت برای درخواست لازم است.";
      });
      const wrap = el("div");
      row.append(label, toggle); wrap.append(row, episodes, save); box.append(wrap);
    }
    root.append(box);
  }
  document.querySelector("#detail-dialog").showModal();
}
function openCart() {
  const list = document.querySelector("#request-items");
  list.replaceChildren();
  for (const item of cart.values()) {
    const row = el("div", "request-row");
    let selection = item.title;
    if (item.kind === "series") selection += " · " + item.seasons.map(function(s){return "فصل "+number.format(s.number)+": "+s.episodes.map(function(n){return number.format(n);}).join("،");}).join(" | ");
    row.append(el("span", "", selection));
    const remove = el("button", "secondary", "حذف");
    remove.type = "button"; remove.addEventListener("click", function(){cart.delete(item.id);setCartCount();openCart();});
    row.append(remove); list.append(row);
  }
  document.querySelector("#request-message").textContent = cart.size ? "" : "هنوز اثری به درخواست اضافه نکرده‌اید.";
  document.querySelector("#request-dialog").showModal();
}
document.querySelector("#request-form").addEventListener("submit", function(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#request-message");
  if (!cart.size) { setStatus(message, "ابتدا اثر یا قسمت‌های موردنظر را انتخاب کنید.", false); return; }
  const data = Object.fromEntries(new FormData(form).entries());
  data.type = "catalog"; data.items = Array.from(cart.values());
  api("/api/requests", { method:"POST", body:JSON.stringify(data) }).then(function(result) {
    setStatus(message, "درخواست ثبت شد. کد پیگیری: " + result.code, true);
    cart.clear(); setCartCount(); form.reset();
  }).catch(function(error) { setStatus(message, error.message, false); });
});
document.querySelector("#missing-form").addEventListener("submit", function(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#missing-message");
  const d = Object.fromEntries(new FormData(form).entries());
  const item = { title:d.title, kind:d.kind, season:d.season ? Number(d.season) : null, episode:d.episode ? Number(d.episode) : null, audio:d.audio };
  api("/api/requests", { method:"POST", body:JSON.stringify({ type:"missing", name:d.name, note:d.note, items:[item] }) }).then(function(result) {
    setStatus(message, "درخواست ثبت شد. کد پیگیری: " + result.code, true); form.reset();
  }).catch(function(error) { setStatus(message, error.message, false); });
});
document.querySelector("#tracking-form").addEventListener("submit", function(event) {
  event.preventDefault();
  const code = new FormData(event.currentTarget).get("code").trim();
  const message = document.querySelector("#tracking-message");
  api("/api/requests/" + encodeURIComponent(code)).then(function(result) {
    const names = {received:"دریافت شد",searching:"در حال پیگیری",ready:"آماده",dispatched:"ارسال شد",unavailable:"فعلاً پیدا نشد",rejected:"بسته شد"};
    setStatus(message, "وضعیت: " + (names[result.status] || result.status) + (result.status_note ? " · " + result.status_note : "") + (result.updated_at ? " · آخرین تغییر: " + new Date(result.updated_at).toLocaleString("fa-IR") : ""), true);
  }).catch(function(error){setStatus(message,error.message,false);});
});
document.querySelector("#cart-open").addEventListener("click", openCart);
document.querySelector("#request-missing").addEventListener("click", function(){document.querySelector("#missing-dialog").showModal();});
document.querySelector("#track-open").addEventListener("click", function(){document.querySelector("#tracking-dialog").showModal();});
search.addEventListener("input", render);
document.querySelector("#sort").addEventListener("change", render);
categories();
render();
document.querySelector("#api-status").textContent = API_URL ? "درخواست آنلاین فعال است" : "ثبت آنلاین هنوز تنظیم نشده";

