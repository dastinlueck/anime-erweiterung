// Laeuft in jedem Rahmen des aniworld.to-Tabs, denn der Player liegt in einem fremden Rahmen.
// background.js ruft alle paar Sekunden window.zocktPlayer.tick(einstellungen) auf.
(() => {
  if (window.zocktPlayer) return;

  const LONG = 180; // kuerzere Videos sind Werbeclips
  const FALLBACK_INTRO = 90; // uebliche Laenge eines Openings
  const tell = (message) => chrome.runtime.sendMessage(message).catch(() => {});
  let config = null;
  let watched = null; // das Video, das gerade ueberwacht wird

  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && window !== top) tell({ type: "escape" });
  }, true);

  function mainVideo() {
    const videos = [...document.querySelectorAll("video")].filter((v) => v.duration > 0 && Number.isFinite(v.duration));
    return videos.sort((a, b) => b.duration - a.duration)[0] || null;
  }

  // ---------------------------------------------------------------- Ende der Folge
  function watchEnd(video) {
    const done = () => video.duration >= LONG && tell({ type: "ended" });
    video.addEventListener("ended", done);
    // Fehlt dem Player das letzte Videostueck, laedt er endlos und meldet nie "ended".
    // Steht die Zeit kurz vor Schluss still, obwohl nicht pausiert ist, gilt die Folge als zu Ende.
    let last = -1, still = 0;
    setInterval(() => {
      const nearEnd = video.duration - video.currentTime < 15;
      const stuck = nearEnd && !video.paused && !video.ended && !video.seeking && video.currentTime === last;
      still = stuck ? still + 1 : 0;
      last = video.currentTime;
      if (still === 6) done(); // nur einmal je Haenger
    }, 1000);
  }

  // ---------------------------------------------------------------- Knopf und Hinweis im Player
  // Liegt in der obersten Ebene, damit er auch im Vollbild sichtbar ist. Klicks laesst Chrome dort
  // aber nur innerhalb des Vollbild-Elements zu, darum zieht er bei Vollbild dorthin um.
  let host = null, button = null, label = null;
  function ui() {
    if (host) return;
    host = document.createElement("div");
    host.popover = "manual";
    host.style.cssText = "all:initial;position:fixed;inset:auto 28px 76px auto;margin:0;padding:0;border:0;background:none;overflow:visible";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      .box { display:flex; align-items:center; gap:12px; padding:10px 10px 10px 16px; border-radius:14px;
        background:rgb(24 20 46 / .88); backdrop-filter:blur(10px); color:#f4f0ff;
        font:500 15px/1.2 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
        box-shadow:0 8px 28px rgb(0 0 0 / .45); border:1px solid rgb(255 143 184 / .35);
        animation:in .18s ease-out }
      .box[hidden] { display:none }
      span:empty { display:none }
      button { font:inherit; font-weight:600; color:#2a0f1d; background:#ff8fb8; border:0; border-radius:9px;
        padding:9px 14px; cursor:pointer }
      button:hover { background:#ffb3cf }
      button:focus-visible { outline:2px solid #fff; outline-offset:2px }
      @keyframes in { from { opacity:0; transform:translateY(6px) } }
      @media (prefers-reduced-motion: reduce) { .box { animation:none } }
    </style><div class="box" hidden><span></span><button type="button"></button></div>`;
    const box = root.querySelector(".box");
    label = root.querySelector("span");
    button = root.querySelector("button");
    host.box = box;
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "click", "dblclick"]) {
      box.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    }
    document.addEventListener("fullscreenchange", () => shown && raise());
    // Ist das Video selbst im Vollbild, passt nichts hinein: Klicks an der Stelle des Knopfs abfangen
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
      addEventListener(type, (e) => {
        if (!shown || document.fullscreenElement?.tagName !== "VIDEO") return;
        const r = button.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type === "click") button.onclick();
      }, true);
    }
  }
  function raise() {
    const full = document.fullscreenElement;
    const place = full && full.tagName !== "VIDEO" ? full : document.documentElement;
    if (host.parentNode !== place) place.append(host);
    // Erneut zeigen, damit der Knopf ueber einem spaeter gestarteten Vollbild liegt
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  }
  let shown = "";
  function show(id, text, action, onClick) {
    ui();
    if (shown !== id || !host.isConnected) {
      shown = id;
      label.textContent = text;
      button.textContent = action;
      host.box.hidden = false;
      raise();
    }
    button.onclick = onClick;
  }
  function hide() {
    if (!shown) return;
    shown = "";
    host.box.hidden = true;
    if (host.matches(":popover-open")) host.hidePopover();
  }
  let toastTimer = 0, toastUntil = 0;
  function toast(id, text, action, onClick) {
    show(id, text, action, () => { toastUntil = 0; hide(); onClick(); });
    toastUntil = Date.now() + 6000;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => shown === id && Date.now() >= toastUntil && hide(), 6100);
  }

  // ---------------------------------------------------------------- Intro und Ending
  const handled = new Set();
  let episodeKey = "";

  function parts(video) {
    const t = video.currentTime, d = video.duration, list = [];
    if (config.intro !== "off") {
      const op = config.op;
      if (op && t >= op.start && t < op.end - 1) list.push({ kind: "op", start: op.start, end: op.end });
      if (!op && t >= 5 && t < 240) list.push({ kind: "op", guess: true, start: t, end: Math.min(t + FALLBACK_INTRO, d - 1) });
    }
    if (config.ending !== "off") {
      const ed = config.ed;
      if (ed && t >= ed.start && t < ed.end - 1 && t < d - 3) list.push({ kind: "ed", start: ed.start, end: ed.end });
      if (!ed && t >= d - 120 && t < d - 5) list.push({ kind: "ed", guess: true, start: t, end: d });
    }
    return list;
  }

  function skip(video, part) {
    if (part.kind === "op") {
      video.currentTime = part.end;
    } else if (config.next && video.duration - part.end < 20) {
      tell({ type: "ended" }); // danach kommt nichts mehr: gleich zur naechsten Folge
    } else {
      video.currentTime = Math.min(part.end, video.duration - 0.5);
    }
  }

  function check() {
    const video = watched;
    if (!config || !video || !video.isConnected || video.duration < LONG) return hide();
    if (config.key !== episodeKey) {
      episodeKey = config.key;
      handled.clear();
    }
    const part = parts(video).find((p) => !handled.has(p.kind + (p.guess ? "?" : "")));
    if (Date.now() < toastUntil && !part) return; // Hinweis "übersprungen" stehen lassen
    toastUntil = 0; // ein neuer Knopf ersetzt den Hinweis
    if (!part || video.paused) return part ? undefined : hide();
    const id = part.kind + (part.guess ? "?" : "");
    const mode = part.kind === "op" ? config.intro : config.ending;
    const name = part.kind === "op" ? "Intro" : "Ending";

    if (mode === "auto" && !part.guess) {
      handled.add(id);
      skip(video, part);
      const nextEpisode = part.kind === "ed" && config.next && video.duration - part.end < 20;
      if (!nextEpisode) {
        toast(id, `${name} übersprungen`, "Zurück", () => { video.currentTime = part.start; });
      }
      return;
    }
    const hint = part.guess ? (part.kind === "op" ? "Intro-Zeit unbekannt" : "Ending-Zeit unbekannt") : "";
    const action = part.guess && part.kind === "op" ? "Intro überspringen (+1:30)" : `${name} überspringen`;
    show(id, hint, action, () => {
      handled.add(id);
      hide();
      skip(video, part.guess && part.kind === "op" ? { ...part, end: Math.min(video.currentTime + FALLBACK_INTRO, video.duration - 1) } : part);
    });
  }
  setInterval(check, 250);

  // ---------------------------------------------------------------- Crunchyroll-Farben im Player
  let style = null;
  function paint(on) {
    if (!on) return style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.textContent = `
        .jw-progress, .jw-knob, .vjs-play-progress, .vjs-volume-level { background: #f47521 !important; }
        .jw-button-color:hover, .jw-display-icon-container .jw-icon:hover { color: #f47521 !important; }
        .plyr { --plyr-color-main: #f47521; }`;
    }
    if (!style.isConnected) (document.head || document.documentElement).append(style);
  }

  // ---------------------------------------------------------------- Aufruf aus background.js
  window.zocktPlayer = {
    tick(settings) {
      config = settings;
      paint(settings.theme);
      const video = mainVideo();
      if (!video) return null;
      if (!video.zocktWatched) {
        video.zocktWatched = true;
        watchEnd(video);
      }
      watched = video;
      return {
        position: video.currentTime,
        duration: video.duration,
        paused: video.paused || video.ended,
        rate: video.playbackRate || 1,
      };
    },
  };
})();
