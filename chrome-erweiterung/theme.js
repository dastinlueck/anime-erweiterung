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
  let rows = 0; // Aufrufe von continueRow
  let account = null; // zuletzt gelesener Verlauf des Kontos: { time, list }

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

  const numbers = (href) => {
    const m = (href || "").match(/staffel-(\d+)\/episode-(\d+)/);
    return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
  };

  // Folgen einer Staffel mit Titeln, aus deren Seite gelesen (Skripte dort laufen nicht)
  async function seasonEpisodes(slug, s) {
    const key = `zockt-staffel:${slug}/${s}`;
    try {
      const hit = sessionStorage.getItem(key);
      if (hit) return JSON.parse(hit);
    } catch {}
    const html = await (await fetch(`/anime/stream/${slug}/staffel-${s}`)).text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const list = [...doc.querySelectorAll(".episode-row")].map((row) => ({
      href: (row.getAttribute("onclick") || "").match(/'([^']+)'/)?.[1],
      number: clean(row.querySelector(".episode-number-cell")?.textContent),
      title: clean(row.querySelector(".episode-title-ger")?.textContent) || clean(row.querySelector(".episode-title-eng")?.textContent),
    })).filter((e) => e.href);
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch {}
    return list;
  }

  // Folge danach laut Folgenliste, auch ueber das Staffelende hinweg
  async function laterEpisode(slug, { season, episode }) {
    const later = async (s, after) => (await seasonEpisodes(slug, s).catch(() => []))
      .map((e) => ({ ...numbers(e.href), title: e.title })).find((e) => e.season === s && e.episode > after);
    return await later(season, episode) || (season > 0 ? await later(season + 1, 0) : null);
  }

  // Wo es weitergeht: die angefangene Folge, nach einer fertigen die naechste. null = alles geschaut
  async function resumePoint(slug, last, pos) {
    if (!pos) return { ...last, slug };
    if (pos.season !== last.season || pos.episode !== last.episode) {
      // Bis 1.10 trug schon das Oeffnen einer Seite die Folge ein: was wirklich lief, gilt
      const played = (await seasonEpisodes(slug, pos.season).catch(() => []))
        .find((e) => numbers(e.href)?.season === pos.season && numbers(e.href).episode === pos.episode);
      last = { ...last, season: pos.season, episode: pos.episode, episodeTitle: played?.title, next: null };
    }
    if (!pos.duration || !(pos.done || pos.position >= pos.duration * 0.9)) return { ...last, slug, pos: pos.duration ? pos : null };
    // Gab es beim Schauen noch keine naechste: nachsehen, ob inzwischen eine erschienen ist
    const next = last.next || await laterEpisode(slug, last);
    return next ? { ...last, slug, season: next.season, episode: next.episode, episodeTitle: next.title, pos: null } : null;
  }

  // Verlauf des aniworld-Kontos, neueste zuerst: kennt auch Folgen vom Handy oder einem anderen Browser.
  // Leer, wenn niemand angemeldet ist
  const HISTORY = "/account/watch-history";
  function accountHistory() {
    if (!document.querySelector(`a[href$="${HISTORY}"]`)) return [];
    if (!account || Date.now() - account.time > 60_000) account = { time: Date.now(), list: readHistory().catch(() => []) };
    return account.list;
  }
  async function readHistory() {
    const html = await (await fetch(HISTORY, { signal: AbortSignal.timeout(4000) })).text();
    return [...new DOMParser().parseFromString(html, "text/html").querySelectorAll(".seen-card")].map((entry) => {
      const link = entry.querySelector("h2 a");
      const day = entry.textContent.match(/(\d{4}-\d\d-\d\d) (\d\d:\d\d)/);
      const shot = (entry.getAttribute("style") || "").match(/url\(['"]?([^'")]+)/)?.[1];
      return {
        ...numbers(link?.getAttribute("href")), slug: link?.getAttribute("href").match(/\/anime\/(?:stream\/)?([^/]+)/)?.[1],
        title: clean(link?.textContent), episodeTitle: clean(entry.querySelector("p")?.textContent).replace(/^S\d+ E\d+\s*[–-]?\s*/, ""),
        time: day ? new Date(`${day[1]}T${day[2]}`).getTime() : 0, shot: shot && new URL(shot, location.href).href,
      };
    }).filter((e) => e.slug && e.episode && e.time)
      .sort((a, b) => b.time - a.time || b.season - a.season || b.episode - a.episode);
  }

  // Neuester Stand einer Serie: aus diesem Browser oder, wenn dort spaeter geschaut, aus dem Konto
  async function newestPoint(slug, last, pos, history) {
    // Innerhalb weniger Minuten abgehakt statt geschaut: dann zaehlt die hoechste Folge
    const own = history.filter((e) => e.slug === slug);
    const seen = own.filter((e) => own[0].time - e.time < 10 * 60_000)
      .sort((a, b) => b.season - a.season || b.episode - a.episode)[0];
    const here = pos || last;
    const same = seen && here && seen.season === here.season && seen.episode === here.episode;
    if (seen && !same && seen.time > (pos?.time || last?.time || 0)) return { ...seen, account: true };
    return last ? resumePoint(slug, last, pos) : null;
  }

  if (location.pathname === "/") return whenReady(homePage);

  const page = location.pathname.match(/^\/anime\/(?:stream\/)?([^/]+)(?:\/staffel-(\d+)(?:\/episode-(\d+))?)?\/?$/);
  if (!page) return;
  const slug = page[1];
  const season = Number(page[2] || 1);
  const episode = page[3] ? Number(page[3]) : null;
  const lastKey = `last:${slug}`;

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
    // Fuer "Weiterschauen" zaehlt die Folge erst, wenn sie wirklich laeuft: dann schreibt background.js "pos:"
    const entry = {
      season, episode, title: series,
      episodeTitle: clean(title?.querySelector(".episode-title__main")?.textContent), shot: backdropSrc(700),
    };
    chrome.storage.onChanged.addListener((changes) => {
      const pos = changes[`pos:${slug}`]?.newValue;
      if (pos?.season === season && pos.episode === episode) chrome.storage.local.set({ [lastKey]: { ...entry, time: Date.now() } });
    });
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
    sidePanel(panel, entry).catch(() => panel.remove());
  }

  async function sidePanel(panel, entry) {
    const here = await seasonEpisodes(slug, season);
    const index = here.findIndex((e) => numbers(e.href)?.episode === episode);
    let next = index >= 0 ? here[index + 1] : null;
    if (!next) {
      // Letzte Folge der Staffel: der Pfeil-Link der Seite fuehrt zur naechsten Staffel
      const arrow = [...document.querySelectorAll(".episode-layout__stage a.btn")].find((a) => a.textContent.includes("→"));
      const n = numbers(arrow?.getAttribute("href"));
      if (n) next = (await seasonEpisodes(slug, n.season).catch(() => [])).find((e) => numbers(e.href)?.episode === n.episode)
        || { href: arrow.getAttribute("href"), number: String(n.episode), title: "" };
    }

    if (next) {
      const n = numbers(next.href);
      entry.next = { ...n, title: next.title };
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
      const episodes = s === season ? here : await seasonEpisodes(slug, s).catch(() => []);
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

    const stored = await chrome.storage.local.get([lastKey, `pos:${slug}`]);
    let last = await newestPoint(slug, stored[lastKey], stored[`pos:${slug}`], await accountHistory());
    if (!last) return;
    const play = document.querySelector(".series-play-btn");
    // Beim Stand aus dem Konto fuehrt der Knopf der Seite schon zur richtigen Folge
    if (last.account) last = numbers(play?.getAttribute("href")) || last;
    else if (play) {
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
  // Reihe "Weiterschauen" mit den zuletzt geschauten Serien, neueste zuerst
  async function homePage() {
    // Breite der Bildlaufleiste, damit das Titelbild genau bis an beide Raender reicht
    const content = document.querySelector(".site-content");
    const gutter = () => {
      root.style.setProperty("--zockt-sb", `${innerWidth - root.clientWidth}px`);
      if (content) root.style.setProperty("--zockt-pad", getComputedStyle(content).paddingLeft);
    };
    gutter();
    addEventListener("resize", gutter);

    // Auch eine schon offene Startseite (Zurueck-Knopf, anderer Tab) zeigt den neuesten Stand
    addEventListener("pageshow", (e) => e.persisted && continueRow());
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && continueRow());
    await continueRow();
  }

  async function continueRow() {
    const run = ++rows;
    const hero = document.querySelector(".home-hero");
    const all = await chrome.storage.local.get(null);
    const history = await accountHistory();
    const slugs = new Map(); // Serie -> zuletzt geschaut
    for (const [key, value] of Object.entries(all)) if (key.startsWith("last:") && value?.title) slugs.set(key.slice(5), value.time);
    for (const { slug, time } of history) slugs.set(slug, Math.max(time, slugs.get(slug) || 0));
    const latest = [...slugs].sort(([, a], [, b]) => b - a).slice(0, 12);
    const items = (await Promise.all(latest.map(async ([slug]) => {
      const item = await newestPoint(slug, all[`last:${slug}`], all[`pos:${slug}`], history);
      if (!item?.account) return item;
      const next = await nextOf(item);
      // Letzte Folge der Serie, vor ueber einer Woche geschaut: fertig
      return next || Date.now() - item.time < 7 * 86_400_000 ? { ...item, after: next } : null;
    }))).filter(Boolean);
    if (run !== rows) return; // inzwischen laeuft ein neuerer Aufruf
    document.querySelector(".zockt-continue")?.remove();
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
      make("div", { className: "zockt-row-head" },
        make("h2", { className: "zockt-row-title", textContent: "Weiterschauen" }),
        history.length ? make("a", { className: "v2-head__link", href: HISTORY, textContent: "Alle anzeigen" }) : null),
      shelf));
    edges();
  }

  // Naechste Folge aus der Reihe "Weiter anschauen", die aniworld Angemeldeten zeigt, sonst aus der Folgenliste
  function nextOf(item) {
    const poster = document.querySelector(`[aria-labelledby='v2-continue-title'] a.v2-poster[href$="/${item.slug}/staffel-${item.season}/episode-${item.episode}"]`);
    return poster ? numbers(poster.parentElement.querySelector(".v2-poster__next")?.getAttribute("href")) : laterEpisode(item.slug, item);
  }

  function card(item) {
    const pos = item.pos;
    const share = pos ? Math.min(1, pos.position / pos.duration) : 0;
    const shot = make("span", { className: "zockt-card-shot" },
      make("span", { className: "zockt-card-ep", textContent: `S${item.season} E${item.episode}` }));
    if (item.shot) shot.style.setProperty("--zockt-shot", css(item.shot));
    if (share > 0) {
      const bar = make("span", { className: "zockt-card-bar" });
      bar.style.setProperty("--zockt-share", `${(share * 100).toFixed(1)}%`);
      shot.append(bar);
    }
    const left = pos ? Math.max(1, Math.round((pos.duration - pos.position) / 60)) : 0;
    const next = item.after;
    return make("li", {}, make("a", { className: "zockt-card", href: `/anime/stream/${item.slug}/staffel-${item.season}/episode-${item.episode}` },
      shot,
      make("small", { className: "zockt-card-series", textContent: item.title }),
      make("strong", { textContent: item.episodeTitle ? `E${item.episode} – ${item.episodeTitle}` : `Folge ${item.episode}` }),
      left ? make("small", { className: "zockt-card-left", textContent: `noch ${left} Min.` }) : null),
      next ? make("a", { className: "zockt-card-next", href: `/anime/stream/${item.slug}/staffel-${next.season}/episode-${next.episode}`, textContent: `Nächste: S${next.season} E${next.episode}` }) : null);
  }
})();
