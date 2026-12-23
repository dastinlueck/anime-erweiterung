// Liest auf aniworld.to, welche Folge offen ist, und meldet das alle paar Sekunden dem Hintergrund-Skript.
(() => {
  const INTERVAL = 5000;
  const clean = (text) => (text || "").replace(/\s+/g, " ").trim();

  function readEpisode() {
    const m = location.pathname.match(/^\/anime\/(?:stream\/)?([^/]+)\/staffel-(\d+)\/episode-(\d+)/);
    if (!m) return null;
    const [, slug, season, episode] = m;

    // Die Brotkrumen-Navigation kuerzt lange Titel mit "…", darum erst die Info-Karte und den Seitentitel
    // ("Frieren S01E02 | AniWorld") nehmen.
    const text = (selector) => clean(document.querySelector(selector)?.textContent);
    const candidates = [
      text(".series-info-card__title"),
      clean(document.title.replace(/\s*(S\d+E\d+.*|\|.*)$/, "")),
      text(`nav[aria-label="breadcrumb"] a[href$="/${CSS.escape(slug)}"]`),
    ].filter(Boolean);
    const title = candidates.find((t) => !/(…|\.\.\.)$/.test(t)) || candidates[0];
    if (!title) return null;

    let image = "";
    const cover = document.querySelector(".series-info-card__cover img");
    const src = cover && (cover.dataset.src || cover.currentSrc || cover.src); // laedt erst beim Scrollen
    if (src) {
      const url = new URL(src, location.href);
      if (url.pathname.startsWith("/media/")) image = `${url.origin}${url.pathname}?format=jpg`;
    }
    return {
      slug,
      title,
      season: Number(season),
      episode: Number(episode),
      episodeTitle: text(".episode-title__main"),
      image,
    };
  }

  // Folgen aller frueheren Staffeln, damit Intro-Zeiten auch bei zusammengelegten Staffeln passen
  let before;
  async function countBefore() {
    const m = location.pathname.match(/^\/anime\/(?:stream\/)?([^/]+)\/staffel-(\d+)\//);
    if (!m) return;
    const [, slug, season] = m;
    let sum = 0;
    for (let s = 1; s < Number(season); s++) {
      const key = `zockt-folgen:${slug}/${s}`;
      let size = Number(sessionStorage.getItem(key));
      if (!size) {
        const html = await (await fetch(`/anime/stream/${slug}/staffel-${s}`)).text();
        size = new Set(html.match(new RegExp(`/staffel-${s}/episode-\\d+`, "g"))).size;
        if (!size) return; // Seite nicht lesbar: lieber keine Zeiten als falsche
        sessionStorage.setItem(key, size);
      }
      sum += size;
    }
    before = sum;
  }
  countBefore().catch(() => {});

  let reported = false;

  function send(message) {
    // Wurde die Erweiterung neu geladen, gehoert dieses Skript zur alten Fassung: aufhoeren.
    if (!chrome.runtime?.id) return clearInterval(timer);
    chrome.runtime.sendMessage(message).catch(() => {});
  }

  function tick() {
    const episode = readEpisode();
    if (episode) {
      episode.before = before;
      reported = true;
      send({ type: "watch", episode });
    } else if (reported) {
      reported = false;
      send({ type: "leave" });
    }
  }

  const timer = setInterval(tick, INTERVAL);
  addEventListener("pagehide", () => {
    if (reported) send({ type: "leave" });
    reported = false;
  });
  addEventListener("pageshow", (e) => e.persisted && tick());
  tick();

  // Neue Version im Ordner der Erweiterung? Beim Oeffnen der Seite und dann jede Minute nachsehen.
  const updates = setInterval(() => (chrome.runtime?.id ? send({ type: "update" }) : clearInterval(updates)), 60_000);
  send({ type: "update" });
  const typing = () => [...document.querySelectorAll("textarea, input:not([type]), input[type=text], input[type=search], input[type=email], input[type=password]")]
    .some((field) => field.value !== field.defaultValue) || !!document.activeElement?.isContentEditable;
  chrome.runtime.onMessage.addListener((message, _, answer) => {
    if (message.type === "update-ok") answer(typing() ? "busy" : "ok");
    if (message.type === "update-now") {
      answer("ok");
      setTimeout(() => location.reload(), 2500); // dann laeuft die neue Version schon
    }
  });
})();
