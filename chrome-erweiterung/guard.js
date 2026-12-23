// Verhindert Werbefenster auf aniworld.to und im Player-Rahmen. Laeuft in der Seite selbst,
// bevor deren Skripte starten. Auf allen anderen Seiten tut es nichts.
(() => {
  const ANIWORLD = /^(.+\.)?aniworld\.to$/;
  const onAniworld = (origin) => { try { return ANIWORLD.test(new URL(origin).hostname); } catch { return false; } };
  const top = window === window.top;
  if (top ? !ANIWORLD.test(location.hostname) : ![...(location.ancestorOrigins || [])].some(onAniworld)) return;
  const allowed = (url) => { try { return ANIWORLD.test(new URL(url, location.href).hostname); } catch { return false; } };

  // Werbeskripte pruefen oft, ob ihr Fenster aufging; ein stilles Ersatzfenster haelt sie ruhig.
  const dummy = () => ({ closed: false, close() { this.closed = true; }, focus() {}, blur() {}, postMessage() {},
    location: { href: "about:blank", assign() {}, replace() {} }, document: { write() {}, close() {} } });
  window.open = new Proxy(window.open, {
    apply(open, self, args) {
      if (top && args[0] && allowed(args[0])) return Reflect.apply(open, self, args);
      return dummy();
    },
  });

  if (top) return; // Links von aniworld.to selbst bleiben unberuehrt
  // Im Player: Links, die einen neuen Tab zu fremden Seiten oeffnen wuerden
  const sneaky = (a) => a && /^_blank$|^_new$/i.test(a.target) && !allowed(a.href);
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = new Proxy(click, {
    apply(fn, self, args) { if (!sneaky(self)) return Reflect.apply(fn, self, args); },
  });
  addEventListener("click", (e) => {
    if (sneaky(e.target?.closest?.("a"))) e.preventDefault();
  }, true);
})();
