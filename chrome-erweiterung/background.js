// Verbindet die aniworld.to-Seite, den Player im fremden Rahmen und Zockt auf diesem PC.
const ZOCKT = "http://127.0.0.1:47823/";
const PLAYER_ACCESS = { origins: ["https://*/*"] };
const NEXT_TIMEOUT = 60_000; // so lange darf der Wechsel zur naechsten Folge dauern

// ---------------------------------------------------------------- Zockt
async function post(message) {
  const response = await fetch(ZOCKT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`Zockt antwortet mit ${response.status}`);
  return response.json();
}

// ---------------------------------------------------------------- Player
// Startet das Video; wird bis zum Erfolg jede Sekunde aufgerufen.
function startVideo() {
  const video = document.querySelector("video");
  if (!video) return null;
  if (!video.paused) return video.currentTime > 0 ? "playing" : "loading";
  const tries = (window.zocktTries = (window.zocktTries || 0) + 1);
  const button = document.querySelector(
    ".jw-icon-display, .vjs-big-play-button, .plyr__control--overlaid, [class*='big-play'], [class*='play-button']");
  // Abwechselnd Knopf (viele Player laden das Video erst dann) und direkter Start
  if (button && tries % 4 === 1) button.click();
  else if (video.currentSrc && tries % 4 === 3) video.play().catch(() => {});
  return "waiting";
}

async function inPlayer(tabId, func, args = []) {
  if (!(await chrome.permissions.contains(PLAYER_ACCESS))) return [];
  const target = { tabId, allFrames: true };
  const run = (async () => {
    await chrome.scripting.executeScript({ target, files: ["player.js"], injectImmediately: true });
    return chrome.scripting.executeScript({ target, func, args, injectImmediately: true });
  })().catch(() => []);
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000, []));
  return (await Promise.race([run, timeout])).map((r) => r.result).filter(Boolean);
}

// ---------------------------------------------------------------- Weiterschauen
// Merkt sich pro Serie die Folge, die wirklich laeuft (nur lokal). Eine nur geoeffnete Seite zaehlt
// nicht: Zurueck-Knopf und wiederhergestellte Tabs wuerden sonst eine alte Folge eintragen.
const PLAYED_TICKS = 4; // Meldungen mit laufendem Video, je 5 Sekunden
const played = new Map(); // Tab -> { key, ticks }
function savePosition(tabId, episode, video, audible, ending) {
  if (!episode.slug) return;
  const key = `${episode.slug}/${episode.season}/${episode.episode}`;
  const seen = played.get(tabId)?.key === key ? played.get(tabId) : { key, ticks: 0 };
  played.set(tabId, seen);
  const real = video?.duration >= 180 ? video : null; // kuerzer: Werbeclip
  // Ohne Zugriff auf den Player verraet nur der Ton, dass etwas laeuft
  if (real ? !real.paused : !video && audible) seen.ticks++;
  if (seen.ticks < PLAYED_TICKS || (real && !(real.position > 0))) return;
  const { position = 0, duration = 0 } = real || {};
  const done = duration > 0 && (position >= duration * 0.9 || (position >= duration * 0.8 && position >= (ending?.start ?? Infinity)));
  chrome.storage.local.set({ [`pos:${episode.slug}`]: {
    season: Number(episode.season), episode: Number(episode.episode),
    position: Math.round(position), duration: Math.round(duration), done, time: Date.now(),
  } });
}

// ---------------------------------------------------------------- Meldungen der Seite
async function onWatch(message, tab) {
  const { episode } = message;
  const settings = await chrome.storage.local.get(["enabled", "autoNext", "intro", "ending", "theme"]);
  const skip = skipState(episode);
  const config = {
    key: skip.key, op: skip.op || null, ed: skip.ed || null, next: settings.autoNext ?? true,
    intro: settings.intro ?? DEFAULT_SKIP.intro, ending: settings.ending ?? DEFAULT_SKIP.ending,
    theme: settings.theme ?? true,
  };
  // Werbeclips sind kuerzer als die Folge: das laengste Video zaehlt
  const videos = await inPlayer(tab.id, (c) => window.zocktPlayer?.tick(c), [config]);
  const video = videos.sort((a, b) => b.duration - a.duration)[0] || null;
  if (video?.duration >= 180) lookUpSkips(episode, video.duration);
  const { audible } = await chrome.tabs.get(tab.id);
  savePosition(tab.id, episode, video, audible, skip.ed);

  // Angefangene Videos (auch pausierte) schuetzen den Tab vor dem Selbst-Neuladen
  if (video?.position > 0 || audible) await chrome.storage.session.set({ [`video-${tab.id}`]: true });
  else await chrome.storage.session.remove(`video-${tab.id}`);

  const { state } = await chrome.windows.get(tab.windowId);
  if (state !== "fullscreen") await chrome.storage.session.set({ [`window-${tab.windowId}`]: state });
  await chrome.storage.session.set({ now: { tab: tab.id, time: Date.now(), episode, skip: { status: skip.status, op: skip.op, ed: skip.ed } } });

  if (settings.enabled === false) return post({ type: "leave", tab: tab.id, off: true }); // sofort ausblenden
  return post({ type: "watch", tab: tab.id, audible: audible === true, episode, video });
}

// ---------------------------------------------------------------- Intro- und Ending-Zeiten
// Zeiten von AniSkip (von Fans eingetragen). Die kennt Folgen nach MyAnimeList-Nummer; welcher
// Eintrag zu einer aniworld-Staffel gehoert, verraet AniList. aniworld fasst oft mehrere Teile
// einer Staffel zusammen, darum wird ueber die Folgen aller Staffeln durchgezaehlt
// (content.js zaehlt die Folgen der frueheren Staffeln: episode.before).
const DEFAULT_SKIP = { intro: "auto", ending: "button" };
const SERIES = ["TV", "TV_SHORT", "ONA"];
const DAY = 86_400_000;
const skips = new Map(); // Folge -> { status: "loading" | "found" | "none", op, ed }

const episodeKey = (e) => `${e.slug}/${e.season}/${e.episode}`;
function skipState(episode) {
  const key = episodeKey(episode);
  return { key, ...(skips.get(key) || { status: episode.slug && episode.season > 0 ? "loading" : "none" }) };
}

async function cached(key, maxAge, load) {
  const hit = (await chrome.storage.local.get(key))[key];
  if (hit && Date.now() - hit.time < maxAge) return hit.value;
  const value = await load();
  await chrome.storage.local.set({ [key]: { time: Date.now(), value } });
  return value;
}

async function anilist(query, variables) {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`AniList antwortet mit ${response.status}`);
  return (await response.json()).data;
}

// Alle Serien-Teile in Reihenfolge, z. B. Staffel 1 Teil 1, Teil 2, Staffel 2 ...
async function seriesParts(title) {
  const MEDIA = "id idMal format episodes relations { edges { relationType node { id format } } }";
  const byId = async (id) => (await anilist(`query($i:Int){Media(id:$i){${MEDIA}}}`, { i: id })).Media;
  const related = (media, type) => media.relations.edges.find((e) => e.relationType === type && SERIES.includes(e.node.format));
  const found = await anilist(
    `query($s:String){Page(perPage:1){media(search:$s,type:ANIME,format_in:[TV,TV_SHORT,ONA]){${MEDIA}}}}`, { s: title });
  let media = found.Page.media[0];
  if (!media) return [];
  for (let i = 0; i < 12; i++) {
    const before = related(media, "PREQUEL");
    if (!before) break;
    media = await byId(before.node.id);
  }
  const parts = [];
  for (let i = 0; i < 20 && media; i++) {
    parts.push({ mal: media.idMal, episodes: media.episodes });
    const after = related(media, "SEQUEL");
    media = after && (await byId(after.node.id));
  }
  return parts;
}

async function aniskip(mal, episode, duration) {
  const url = `https://api.aniskip.com/v2/skip-times/${mal}/${episode}?types%5B%5D=op&types%5B%5D=ed&episodeLength=${Math.round(duration)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`AniSkip antwortet mit ${response.status}`);
  const { results = [] } = await response.json();
  // Nur Zeiten fuer ein gleich langes Video, sonst passen sie nicht (andere Fassung)
  const fits = results.filter((r) => !(r.episodeLength > 0) || Math.abs(r.episodeLength - duration) < 8);
  const pick = (type) => {
    const r = fits.find((x) => x.skipType === type);
    return r ? { start: r.interval.startTime, end: r.interval.endTime } : null;
  };
  return { op: pick("op"), ed: pick("ed") };
}

function lookUpSkips(episode, duration) {
  const key = episodeKey(episode);
  if (skips.has(key) || !episode.slug || !(episode.season > 0) || typeof episode.before !== "number") return;
  skips.set(key, { status: "loading" });
  (async () => {
    const times = await cached(`skip:${key}`, 7 * DAY, async () => {
      const parts = await cached(`parts:${episode.slug}`, 7 * DAY, () => seriesParts(episode.title));
      let number = episode.before + episode.episode;
      for (const part of parts) {
        if (part.episodes == null || number <= part.episodes) return part.mal ? aniskip(part.mal, number, duration) : {};
        number -= part.episodes;
      }
      return {};
    });
    skips.set(key, times.op || times.ed ? { status: "found", ...times } : { status: "none" });
  })().catch((error) => {
    console.warn("Intro-Zeiten:", error);
    skips.set(key, { status: "none" });
    setTimeout(() => skips.delete(key), 10 * 60_000); // spaeter noch einmal versuchen
  });
}

async function onResume(message, tab) {
  const key = `next-${tab.id}`;
  const wish = (await chrome.storage.session.get(key))[key];
  if (!wish) return null;
  await chrome.storage.session.remove(key);
  if (wish.path !== message.path || Date.now() - wish.time > NEXT_TIMEOUT) return null;
  await busy();
  if (wish.fullscreen) await chrome.windows.update(tab.windowId, { state: "fullscreen" }).catch(() => {});
  return wish;
}

async function onWindowRestore(tab) {
  const key = `window-${tab.windowId}`;
  const state = (await chrome.storage.session.get(key))[key] || "maximized";
  await chrome.windows.update(tab.windowId, { state });
}

const handlers = {
  status: () => post({ type: "status" }).catch(() => ({ ok: false })),
  watch: onWatch,
  async leave(_, tab) {
    await chrome.storage.session.remove(`video-${tab.id}`);
    const { now } = await chrome.storage.session.get("now");
    if (now?.tab === tab.id) await chrome.storage.session.remove("now");
    return post({ type: "leave", tab: tab.id });
  },
  async ended(_, tab) {
    await busy();
    const { autoNext = true } = await chrome.storage.local.get("autoNext");
    if (autoNext) await chrome.tabs.sendMessage(tab.id, { type: "ended" }, { frameId: 0 });
  },
  escape: (_, tab) => chrome.tabs.sendMessage(tab.id, { type: "escape" }, { frameId: 0 }),
  async next({ path, fullscreen, language }, tab) {
    await busy();
    await chrome.storage.session.set({ [`next-${tab.id}`]: { path, fullscreen, language, time: Date.now() } });
  },
  resume: onResume,
  async play(_, tab) {
    const results = await inPlayer(tab.id, startVideo);
    return results.includes("playing") ? "playing" : "waiting";
  },
  "window-restore": (_, tab) => onWindowRestore(tab),
  update: checkUpdate,
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message.type];
  if (!handler || (message.type !== "status" && !sender.tab)) return false;
  // Fehler (Zockt laeuft nicht, Tab schon zu) sind harmlos: die naechste Meldung kommt gleich.
  Promise.resolve(handler(message, sender.tab)).then((r) => sendResponse(r ?? null), () => sendResponse(null));
  return true; // Antwort kommt spaeter
});

// ---------------------------------------------------------------- Werbefenster
// guard.js muss in den Player-Rahmen, und der kommt von wechselnden Adressen.
const GUARD = "werbefenster";
let guardQueue = Promise.resolve();
function setupGuard() {
  guardQueue = guardQueue.then(async () => {
    const { blockAds = true } = await chrome.storage.local.get("blockAds");
    const everywhere = await chrome.permissions.contains(PLAYER_ACCESS);
    await chrome.scripting.unregisterContentScripts({ ids: [GUARD] }).catch(() => {});
    if (!blockAds) return;
    await chrome.scripting.registerContentScripts([{
      id: GUARD, js: ["guard.js"], world: "MAIN", runAt: "document_start", allFrames: true, matchOriginAsFallback: true,
      matches: everywhere ? ["https://*/*"] : ["https://aniworld.to/*"],
    }]);
  }).catch((error) => console.warn("Werbefenster-Schutz:", error));
  return guardQueue;
}
chrome.runtime.onInstalled.addListener(setupGuard);
chrome.runtime.onStartup.addListener(setupGuard);
chrome.permissions.onAdded.addListener(setupGuard);
chrome.permissions.onRemoved.addListener(setupGuard);
chrome.storage.onChanged.addListener((changes) => { if ("blockAds" in changes) setupGuard(); });

// ---------------------------------------------------------------- Selbst-Neuladen
// Die Erweiterung liegt entpackt in einem Ordner. Steht dort eine andere Version, laedt sie sich
// neu, aber nur, wenn es niemanden stoert. Danach laden sich die offenen aniworld-Seiten neu.
const BUSY_TIME = 60_000;
const busy = () => chrome.storage.session.set({ busy: Date.now() }); // Folgenwechsel laeuft
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const onDisk = (file) => fetch(chrome.runtime.getURL(file), { cache: "no-store" });

// Neue Version im Ordner, sofern sie vollstaendig ist (sonst wuerde Chrome die Erweiterung abschalten)
async function newVersion() {
  const manifest = await (await onDisk("manifest.json")).json();
  if (!manifest.version || manifest.version === chrome.runtime.getManifest().version) return null;
  const files = [
    "guard.js", "player.js", manifest.background.service_worker, manifest.action.default_popup,
    ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap((c) => [...(c.js || []), ...(c.css || [])]),
  ];
  for (const file of files) if (!(await onDisk(file)).ok) return null;
  return manifest.version;
}

async function videoOpen() {
  const stored = await chrome.storage.session.get(null);
  if (Date.now() - (stored.busy || 0) < BUSY_TIME) return true;
  for (const key of Object.keys(stored).filter((k) => k.startsWith("video-"))) {
    const tab = await chrome.tabs.get(Number(key.slice(6))).catch(() => null);
    if (tab && !tab.discarded) return true;
  }
  return false;
}

// Fragt alle Tabs; nur die aniworld-Seiten antworten
async function askTabs(type) {
  const tabs = await chrome.tabs.query({});
  return Promise.all(tabs.map((tab) =>
    Promise.race([chrome.tabs.sendMessage(tab.id, { type }, { frameId: 0 }).catch(() => null), wait(1000)])));
}

let checking = false;
async function checkUpdate() {
  if (checking) return;
  checking = true;
  try {
    const version = await newVersion();
    if (!version || (await chrome.storage.local.get("updateTried")).updateTried === version) return;
    await wait(3000); // vielleicht wird gerade noch kopiert
    if ((await newVersion()) !== version || (await videoOpen())) return;
    if ((await askTabs("update-ok")).includes("busy")) return;
    // Jede Version nur einmal versuchen, damit nie eine Endlosschleife entsteht
    await chrome.storage.local.set({ updateTried: version });
    await askTabs("update-now");
    chrome.runtime.reload();
  } finally {
    checking = false;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  played.delete(tabId);
  chrome.storage.session.remove(`video-${tabId}`);
  chrome.storage.session.get("now").then(({ now }) => now?.tab === tabId && chrome.storage.session.remove("now"));
  post({ type: "leave", tab: tabId }).catch(() => {});
});
