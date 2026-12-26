// Startet am Ende einer Folge automatisch die naechste (laeuft zusammen mit content.js auf aniworld.to).
(() => {
  const COUNTDOWN = 5;
  const START_TRIES = 40; // je eine Sekunde
  const PLAYER = "#player-iframe";
  const tell = (message) => chrome.runtime.sendMessage(message).catch(() => null);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const position = (path) => {
    const m = path.match(/\/staffel-(\d+)\/episode-(\d+)\/?$/);
    return m && { season: Number(m[1]), episode: Number(m[2]) };
  };

  // Link "Staffel 1 · E2 →" der Seite; fuehrt nach der letzten Folge zur naechsten Staffel.
  function findNext() {
    const now = position(location.pathname);
    if (!now || now.season === 0) return null; // Filme und Specials laufen nicht weiter
    const anime = location.pathname.split("/staffel-")[0];
    const later = [...document.querySelectorAll('a[href*="/episode-"]')]
      .map((a) => new URL(a.href, location.href).pathname)
      .filter((path) => path.split("/staffel-")[0] === anime)
      .map((path) => ({ path, ...position(path) }))
      .filter((p) => p.season > now.season || (p.season === now.season && p.episode > now.episode))
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    return later[0]?.path || null;
  }

  // ---- Hinweis unten rechts
  let box = null;
  function notice(text, onCancel) {
    box?.remove();
    box = null;
    if (!text) return;
    // Im Vollbild des Players sind Klicks auf die Seite gesperrt, ausser in einem modalen Dialog
    const modal = onCancel && document.fullscreenElement;
    box = document.createElement(modal ? "dialog" : "div");
    box.setAttribute("role", "status");
    box.style.cssText = "position:fixed;right:24px;bottom:24px;z-index:2147483647;display:flex;gap:14px;align-items:center;" +
      "padding:12px 16px;border:0;border-radius:8px;background:#16181d;color:#fff;font:15px system-ui,sans-serif;" +
      "box-shadow:0 4px 20px #0008;inset:auto 24px 24px auto;margin:0";
    const label = document.createElement("span");
    label.textContent = text;
    box.append(label);
    if (onCancel) {
      const button = document.createElement("button");
      button.textContent = "Abbrechen";
      button.style.cssText = "font:inherit;padding:6px 12px;border:0;border-radius:6px;background:#fff;color:#16181d;cursor:pointer";
      button.onclick = onCancel;
      box.append(button);
    }
    document.body.append(box);
    if (modal) {
      box.addEventListener("cancel", onCancel); // Escape
      box.showModal();
    } else {
      box.popover = "manual"; // oberste Ebene, auch ueber dem fensterfuellenden Player
      box.showPopover();
    }
    return label;
  }

  // ---- Fensterfuellender Player: echtes Vollbild geht nach einem Seitenwechsel nur mit einem Klick
  let filled = false;
  function fill() {
    const player = document.querySelector(PLAYER);
    if (!player) return;
    filled = true;
    player.popover = "manual";
    player.style.cssText += ";position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;" +
      "margin:0;padding:0;border:0;background:#000";
    player.showPopover();
    document.documentElement.style.overflow = "hidden";
  }
  function unfill() {
    if (!filled) return;
    filled = false;
    const player = document.querySelector(PLAYER);
    player?.removeAttribute("popover");
    for (const name of ["position", "inset", "width", "height", "max-width", "max-height", "margin", "padding", "border", "background"])
      player?.style.removeProperty(name);
    document.documentElement.style.overflow = "";
    tell({ type: "window-restore" });
  }
  addEventListener("keydown", (e) => e.key === "Escape" && unfill(), true);

  // ---- Ende der Folge
  let running = false;
  async function onEnded() {
    const next = findNext();
    if (running) return;
    if (!next) return unfill();
    running = true;
    let cancelled = false;
    const { season, episode } = position(next);
    const text = (s) => `Staffel ${season} · Folge ${episode} startet in ${s} …`;
    const label = notice(text(COUNTDOWN), () => { cancelled = true; });
    for (let s = COUNTDOWN; s > 0 && !cancelled; s--) {
      label.textContent = text(s);
      for (let i = 0; i < 10 && !cancelled; i++) await sleep(100);
    }
    notice(null);
    running = false;
    if (cancelled) return unfill();
    await tell({
      type: "next",
      path: next,
      fullscreen: filled || document.fullscreenElement !== null,
      language: document.querySelector(".hb-lang.active")?.textContent.replace(/\s+/g, " ").trim() || "",
    });
    location.assign(next);
  }

  // ---- Neue Folge: Player starten
  async function resume() {
    const wish = await tell({ type: "resume", path: location.pathname });
    if (!wish) return;
    const language = [...document.querySelectorAll(".hb-lang")]
      .find((b) => b.textContent.replace(/\s+/g, " ").trim() === wish.language);
    if (language && !language.classList.contains("active")) {
      language.click();
      await sleep(1000);
    }
    const player = document.querySelector(PLAYER);
    if (!player) return;
    if (wish.fullscreen) fill();
    // Dem fremden Rahmen das Starten mit Ton erlauben; das gilt erst nach erneutem Laden.
    // "*", weil aniworld.to auf die Adresse des Anbieters weiterleitet.
    player.allow = [player.allow, "autoplay *"].filter(Boolean).join("; ");
    player.loading = "eager";
    player.src = player.src;
    for (let i = 0; i < START_TRIES; i++) {
      await sleep(1000);
      if ((await tell({ type: "play" })) === "playing") return;
    }
    notice("Die Folge ließ sich nicht automatisch starten. Bitte einmal auf Play klicken.");
    setTimeout(notice, 8000);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "ended") onEnded();
    if (message.type === "escape") unfill();
  });
  resume();
})();
