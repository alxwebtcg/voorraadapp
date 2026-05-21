const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));

document.documentElement.classList.toggle("ios-standalone", isStandalone);
document.documentElement.classList.toggle("is-offline", !navigator.onLine);

window.addEventListener("online", () => {
  document.documentElement.classList.remove("is-offline");
});

window.addEventListener("offline", () => {
  document.documentElement.classList.add("is-offline");
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(error => {
      console.warn("Service worker registration failed:", error);
    });
  });
}
