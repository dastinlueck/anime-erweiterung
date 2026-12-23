// Crunchyroll-Stil auf aniworld.to ein- und ausschalten (Aussehen in theme.css) und die
// Teile ergaenzen, die es auf aniworld nicht gibt: Folgenliste mit Titeln, "Naechste Folge",
// "Weiterschauen", Kommentare auf Knopfdruck. Eingefuegte Teile tragen die Klasse zockt-ui
// und sind bei ausgeschaltetem Design unsichtbar. Der Player wird nie verschoben, sonst
// wuerde das Video neu laden.
(() => {
  const CACHE = "zockt-theme"; // Kopie der Einstellung in der Seite, damit nichts aufblitzt
  const root = document.documentElement;
  const clean = (text) => (text || "").replace(/\s+/g, " ").trim();
  let font = null;

  function apply(on) {
    root.classList.toggle("zockt-cr", on);
    try { localStorage.setItem(CACHE, on ? "1" : "0"); } catch {}
    if (on && !font) {
      font = document.createElement("link");
      font.rel = "stylesheet";
      font.href = "https://fonts.googleapis.com/css2?family=Lato:wght@400;700;900&display=swap";
      (document.head || root).append(font);
    }
  }
  let cached = null;
  try { cached = localStorage.getItem(CACHE); } catch {}
  apply(cached !== "0");
  chrome.storage.local.get("theme").then(({ theme = true }) => apply(theme));
  chrome.storage.onChanged.addListener((changes) => {
    if ("theme" in changes) apply(changes.theme.newValue !== false);
  });

  // ---------------------------------------------------------------- Hilfen
  function make(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }
  const css = (src) => `url("${src.replace(/"/g, "%22")}")`;
  const whenReady = (run) => {
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", run, { once: true });
    else run();
  };

  // Titelbild der Serie in passender Groesse. Die Seite laedt es erst spaeter (data-srcset),
  // also direkt dort lesen
  function backdropSrc(width = Infinity) {
    const picture = document.querySelector(".backdrop-picture picture");
    const source = picture?.querySelector("source");
    const entries = (source?.dataset.srcset || source?.srcset || "").split(",")
      .map((entry) => clean(entry).split(" "))
      .map(([src, w]) => ({ src, w: parseInt(w) || 0 }))
      .filter((e) => e.src && !e.src.startsWith("data:"))
      .sort((a, b) => a.w - b.w);
    const img = picture?.querySelector("img");
    const pick = entries.find((e) => e.w >= width) || entries.at(-1)
      || [img?.dataset.src, img?.currentSrc].filter((s) => s && !s.startsWith("data:")).map((src) => ({ src }))[0];
    return pick ? new URL(pick.src, location.href).href : null;
  }

  if (location.pathname === "/") return whenReady(homePage);

  const page = location.pathname.match(/^\/anime\/(?:stream\/)?([^/]+)(?:\/staffel-(\d+)(?:\/episode-(\d+))?)?\/?$/);
  if (!page) return;
  const slug = page[1];
  const season = Number(page[2] || 1);
  const episode = page[3] ? Number(page[3]) : null;
  const lastKey = `last:${slug}`;
  const seasonUrl = (s) => `/anime/stream/${slug}/staffel-${s}`;
  const numbers = (href) => {
    const m = (href || "").match(/staffel-(\d+)\/episode-(\d+)/);
    return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
  };

  // Folgen einer Staffel mit Titeln, aus deren Seite gelesen (Skripte dort laufen nicht)
  async function seasonEpisodes(s) {
    const key = `zockt-staffel:${slug}/${s}`;
    try {
      const hit = sessionStorage.getItem(key);
      if (hit) return JSON.parse(hit);
    } catch {}
    const html = await (await fetch(seasonUrl(s))).text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const list = [...doc.querySelectorAll(".episode-row")].map((row) => ({
      href: (row.getAttribute("onclick") || "").match(/'([^']+)'/)?.[1],
      number: clean(row.querySelector(".episode-number-cell")?.textContent),
      title: clean(row.querySelector(".episode-title-ger")?.textContent) || clean(row.querySelector(".episode-title-eng")?.textContent),
    })).filter((e) => e.href);
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch {}
    return list;
  }

  function backdrop(use) {
    const src = backdropSrc();
    if (src) use(css(src));
  }

  function commentsButton() {
    const button = make("button", { type: "button", className: "zockt-ui zockt-comments-btn", textContent: "Kommentare anzeigen" });
    button.addEventListener("click", () => {
      const open = root.classList.toggle("zockt-comments");
      button.textContent = open ? "Kommentare ausblenden" : "Kommentare anzeigen";
    });
    return button;
  }

  // ---------------------------------------------------------------- Folgenseite
  function episodePage() {
    const layout = document.querySelector(".episode-layout");
    if (!layout) return;
    const title = layout.querySelector(".episode-title");
    const series = clean(document.querySelector(".series-info-card__title")?.textContent)
      || clean(title?.querySelector(".episode-title__context")?.textContent.split("·")[0]);
    chrome.storage.local.set({ [lastKey]: {
      season, episode, time: Date.now(), title: series,
      episodeTitle: clean(title?.querySelector(".episode-title__main")?.textContent), shot: backdropSrc(700),
    } });
    if (title) {
      title.before(make("a", { className: "zockt-ui zockt-series", href: `/anime/stream/${slug}`, textContent: series }));
      title.querySelector(".episode-title__main")?.setAttribute("data-zockt-prefix", `E${episode} – `);
    }
    layout.querySelector(".episode-layout__main #comments")?.before(commentsButton());
    // Der Punkt vor "Beschreibung anzeigen" verschwindet mit dem Link
    const toggle = layout.querySelector(".js-toggle-desc");
    const dot = toggle?.previousSibling;
    if (dot?.nodeType === Node.TEXT_NODE && dot.textContent.includes("·")) {
      dot.replaceWith(make("span", { className: "zockt-dot", textContent: dot.textContent }));
    }

    const side = layout.querySelector(".episode-layout__side");
    if (!side) return;
    const panel = make("div", { className: "zockt-ui zockt-panel" });
    side.prepend(panel);
    backdrop((url) => panel.style.setProperty("--zockt-shot", url));
    sidePanel(panel).catch(() => panel.remove());
  }

  async function sidePanel(panel) {
    const here = await seasonEpisodes(season);
    const index = here.findIndex((e) => numbers(e.href)?.episode === episode);
    let next = index >= 0 ? here[index + 1] : null;
    if (!next) {
      // Letzte Folge der Staffel: der Pfeil-Link der Seite fuehrt zur naechsten Staffel
      const arrow = [...document.querySelectorAll(".episode-layout__stage a.btn")].find((a) => a.textContent.includes("→"));
      const n = numbers(arrow?.getAttribute("href"));
      if (n) next = (await seasonEpisodes(n.season).catch(() => [])).find((e) => numbers(e.href)?.episode === n.episode)
        || { href: arrow.getAttribute("href"), number: String(n.episode), title: "" };
    }

    if (next) {
      const n = numbers(next.href);
      panel.append(
        make("h2", { className: "zockt-label", textContent: "Nächste Folge" }),
        make("a", { className: "zockt-next", href: next.href },
          make("span", { className: "zockt-thumb" }, make("span", { textContent: `E${n.episode}` })),
          make("span", { className: "zockt-next-text" },
            make("small", { textContent: `S${n.season} E${n.episode}` }),
            make("strong", { textContent: next.title || `Folge ${n.episode}` }))));
    }

    // Die Staffelleiste steht zweimal in der Seite (Handy und Computer)
    const seasons = [...new Set([...document.querySelectorAll("#season-nav a")]
      .map((a) => Number(a.getAttribute("href")?.match(/staffel-(\d+)/)?.[1])))]
      .filter((s) => Number.isFinite(s) && s > 0);
    const select = make("select", { className: "zockt-season", ariaLabel: "Staffel" },
      ...seasons.map((s) => make("option", { value: s, textContent: `Staffel ${s}`, selected: s === season })));
    const list = make("ol", { className: "zockt-list" });
    panel.append(make("div", { className: "zockt-listhead" },
      make("h2", { className: "zockt-label", textContent: "Folgen" }), seasons.length > 1 ? select : null), list);

    async function show(s) {
      const episodes = s === season ? here : await seasonEpisodes(s).catch(() => []);
      list.replaceChildren(...episodes.map((e) => {
        const n = numbers(e.href);
        const link = make("a", { href: e.href },
          make("span", { className: "num", textContent: `E${n?.episode ?? e.number}` }),
          make("span", { className: "title", textContent: e.title || `Folge ${e.number}` }));
        if (s === season && n?.episode === episode) link.setAttribute("aria-current", "page");
        return make("li", {}, link);
      }));
      const current = list.querySelector("[aria-current]");
      list.scrollTop = current ? current.parentElement.offsetTop - list.offsetTop - 60 : 0;
    }
    select.addEventListener("change", () => show(Number(select.value)));
    await show(season);
  }

  // ---------------------------------------------------------------- Serienseite
  async function seriesPage() {
    const table = document.querySelector(".episode-table");
    if (table) {
      backdrop((url) => table.style.setProperty("--zockt-shot", url));
      // Jede Folge zeigt einen anderen Ausschnitt des Titelbilds als Vorschaubild
      document.querySelectorAll(".episode-row").forEach((row, i) => {
        row.style.setProperty("--zockt-x", `${(i * 37) % 100}%`);
        row.style.setProperty("--zockt-y", `${(i * 61) % 100}%`);
      });
    }
    document.querySelector("section:has(> [id^='react-'])")?.before(commentsButton());

    const last = (await chrome.storage.local.get(lastKey))[lastKey];
    if (!last) return;
    const play = document.querySelector(".series-play-btn");
    if (play) {
      const label = play.querySelector("span") || play;
      const original = { href: play.getAttribute("href"), text: label.textContent };
      const update = () => {
        const on = root.classList.contains("zockt-cr");
        play.setAttribute("href", on ? `/anime/stream/${slug}/staffel-${last.season}/episode-${last.episode}` : original.href);
        label.textContent = on ? `Weiterschauen: S${last.season} E${last.episode}` : original.text;
      };
      update();
      new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ["class"] });
    }
    for (const row of document.querySelectorAll(".episode-row")) {
      const n = numbers(row.getAttribute("onclick"));
      if (n) row.classList.toggle("zockt-last", n.season === last.season && n.episode === last.episode);
    }
  }

  whenReady(() => (episode ? episodePage() : seriesPage()));

  // ---------------------------------------------------------------- Startseite
  // Reihe "Weiterschauen" mit den zuletzt geoeffneten Folgen, neueste zuerst
  async function homePage() {
    // Breite der Bildlaufleiste, damit das Titelbild genau bis an beide Raender reicht
    const content = document.querySelector(".site-content");
    const gutter = () => {
      root.style.setProperty("--zockt-sb", `${innerWidth - root.clientWidth}px`);
      if (content) root.style.setProperty("--zockt-pad", getComputedStyle(content).paddingLeft);
    };
    gutter();
    addEventListener("resize", gutter);

    const hero = document.querySelector(".home-hero");
    const all = await chrome.storage.local.get(null);
    const items = Object.entries(all)
      .filter(([key, value]) => key.startsWith("last:") && value?.title)
      .map(([key, value]) => ({ ...value, slug: key.slice(5), pos: all[`pos:${key.slice(5)}`] }))
      .sort((a, b) => b.time - a.time)
      .slice(0, 12);
    if (!hero || !items.length) return;

    const track = make("ul", { className: "zockt-cards" }, ...items.map(card));
    const arrow = (dir, label) => {
      const button = make("button", { type: "button", className: `zockt-arrow zockt-arrow--${dir}`, ariaLabel: label });
      button.addEventListener("click", () => track.scrollBy({ left: (dir === "next" ? 1 : -1) * track.clientWidth * 0.8, behavior: "smooth" }));
      return button;
    };
    const shelf = make("div", { className: "zockt-shelf" }, arrow("prev", "Zurück"), track, arrow("next", "Weiter"));
    const edges = () => {
      shelf.classList.toggle("at-start", track.scrollLeft < 8);
      shelf.classList.toggle("at-end", track.scrollLeft + track.clientWidth > track.scrollWidth - 8);
    };
    track.addEventListener("scroll", edges, { passive: true });
    addEventListener("resize", edges);
    hero.after(make("section", { className: "zockt-ui zockt-continue" },
      make("h2", { className: "zockt-row-title", textContent: "Weiterschauen" }), shelf));
    edges();
  }

  function card(item) {
    const pos = item.pos;
    const same = pos && pos.season === item.season && pos.episode === item.episode && pos.duration > 0;
    const share = same ? Math.min(1, pos.position / pos.duration) : 0;
    const shot = make("span", { className: "zockt-card-shot" },
      make("span", { className: "zockt-card-ep", textContent: `S${item.season} E${item.episode}` }));
    if (item.shot) shot.style.setProperty("--zockt-shot", css(item.shot));
    if (share > 0) {
      const bar = make("span", { className: "zockt-card-bar" });
      bar.style.setProperty("--zockt-share", `${(share * 100).toFixed(1)}%`);
      shot.append(bar);
    }
    const left = same && share < 0.95 ? Math.max(1, Math.round((pos.duration - pos.position) / 60)) : 0;
    return make("li", {}, make("a", { className: "zockt-card", href: `/anime/stream/${item.slug}/staffel-${item.season}/episode-${item.episode}` },
      shot,
      make("small", { className: "zockt-card-series", textContent: item.title }),
      make("strong", { textContent: item.episodeTitle ? `E${item.episode} – ${item.episodeTitle}` : `Folge ${item.episode}` }),
      left ? make("small", { className: "zockt-card-left", textContent: `noch ${left} Min.` }) : null));
  }
})();
