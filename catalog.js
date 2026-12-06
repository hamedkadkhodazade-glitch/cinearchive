const films = window.cineArchiveFilms;
const search = document.querySelector("#search");
const count = document.querySelector("#count");
const grid = document.querySelector("#films");
const number = new Intl.NumberFormat("fa-IR");

function normalize(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[\s\u200C]+/g, " ").trim();
}

function filmCard(film) {
  const card = document.createElement("li");
  card.className = "film";
  const poster = document.createElement("div");
  poster.className = "poster";
  if (film.image) {
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.src = film.image;
    image.addEventListener("error", () => { poster.textContent = "بدون پوستر"; }, { once: true });
    poster.append(image);
  } else {
    poster.textContent = "بدون پوستر";
  }
  const title = document.createElement("h2");
  title.dir = "auto";
  title.textContent = film.title;
  card.append(poster, title);
  return card;
}

if (Array.isArray(films)) {
  const indexedFilms = films.map(film => ({ film, title: normalize(film.title) }));
  let generation = 0;
  function render() {
    const current = ++generation;
    const query = normalize(search.value);
    const matches = indexedFilms.filter(entry => entry.title.includes(query));
    count.textContent = matches.length ? number.format(matches.length) + " فیلم" : "فیلمی پیدا نشد.";
    grid.replaceChildren();
    let offset = 0;
    function appendBatch() {
      if (current !== generation) return;
      const batch = document.createDocumentFragment();
      const end = Math.min(offset + 120, matches.length);
      for (; offset < end; offset++) batch.append(filmCard(matches[offset].film));
      grid.append(batch);
      if (offset < matches.length) requestAnimationFrame(appendBatch);
    }
    appendBatch();
  }
  search.addEventListener("input", render);
  render();
} else {
  search.disabled = true;
  count.textContent = "فایل فهرست در دسترس نیست.";
}
