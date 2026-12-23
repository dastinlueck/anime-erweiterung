const PLAYER_ACCESS = { origins: ["https://*/*"] };
const DEFAULTS = { enabled: true, autoNext: true, blockAds: true, theme: true, intro: "auto", ending: "button" };
const $ = (id) => document.getElementById(id);
const SWITCHES = ["enabled", "autoNext", "blockAds", "theme"];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function setSegment(name, value) {
  const seg = document.querySelector(`.seg[data-name="${name}"]`);
  const inputs = [...seg.querySelectorAll("input")];
  const i = Math.max(0, inputs.findIndex((input) => input.value === value));
  inputs[i].checked = true;
  seg.style.setProperty("--i", i);
}

function showEpisode(now) {
  const fresh = now && Date.now() - now.time < 20_000;
  const e = fresh ? now.episode : null;
  $("title").textContent = e ? e.title : "Gerade läuft kein Anime";
  $("episode").textContent = e
    ? [`Staffel ${e.season}, Folge ${e.episode}`, e.episodeTitle].filter(Boolean).join(" – ")
    : "Öffne eine Folge auf aniworld.to.";
  const poster = $("poster");
  if (e?.image) {
    if (poster.tagName !== "IMG") {
      const img = document.createElement("img");
      img.id = "poster";
      img.className = "poster";
      img.alt = "";
      poster.replaceWith(img);
    }
    if ($("poster").src !== e.image) $("poster").src = e.image;
    $("now").style.setProperty("--cover", `url("${e.image.replace(/"/g, "%22")}")`);
  } else if (poster.tagName === "IMG") {
    const div = document.createElement("div");
    div.id = "poster";
    div.className = "poster empty";
    div.textContent = "◐";
    div.setAttribute("aria-hidden", "true");
    poster.replaceWith(div);
    $("now").style.removeProperty("--cover");
  }

  const skip = fresh ? now.skip : null;
  const info = $("skipinfo");
  if (!skip) info.textContent = "";
  else if (skip.status === "loading") info.textContent = "Suche Intro- und Ending-Zeiten für diese Folge …";
  else if (skip.status === "found") {
    const parts = [skip.op && `Intro ${clock(skip.op.start)}–${clock(skip.op.end)}`, skip.ed && `Ending ${clock(skip.ed.start)}–${clock(skip.ed.end)}`];
    info.textContent = `Diese Folge: ${parts.filter(Boolean).join(", ")}.`;
  } else info.textContent = "Für diese Folge sind keine Zeiten bekannt. Der Knopf springt beim Intro 1:30 vor.";
}

async function refresh() {
  $("access").hidden = await chrome.permissions.contains(PLAYER_ACCESS);
  const settings = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  for (const id of SWITCHES) $(id).checked = settings[id];
  setSegment("intro", settings.intro);
  setSegment("ending", settings.ending);

  const { now } = await chrome.storage.session.get("now").catch(() => ({}));
  showEpisode(now);

  const reply = await chrome.runtime.sendMessage({ type: "status" }).catch(() => null);
  const status = $("status");
  if (!reply?.ok) {
    status.className = "status error";
    status.textContent = "Zockt läuft nicht";
  } else if (!settings.enabled) {
    status.className = "status";
    status.textContent = "Discord-Anzeige ist aus";
  } else if (reply.playing) {
    status.className = "status ok";
    status.textContent = "In Discord sichtbar";
  } else {
    status.className = "status";
    status.textContent = "Mit Zockt verbunden";
  }
}

for (const id of SWITCHES) {
  $(id).addEventListener("change", async () => {
    await chrome.storage.local.set({ [id]: $(id).checked });
    refresh();
  });
}
for (const seg of document.querySelectorAll(".seg")) {
  seg.addEventListener("change", (e) => {
    setSegment(seg.dataset.name, e.target.value);
    chrome.storage.local.set({ [seg.dataset.name]: e.target.value });
  });
}
$("allow").addEventListener("click", async () => {
  await chrome.permissions.request(PLAYER_ACCESS);
  refresh();
});

refresh();
setInterval(refresh, 2000);

$("version").textContent = `Version ${chrome.runtime.getManifest().version}, aktualisiert sich selbst`;
