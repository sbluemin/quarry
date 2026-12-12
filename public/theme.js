// Restore the palette before the first paint, even while the editor loads.
try {
  if (JSON.parse(localStorage.getItem("theme")) === "dark") {
    document.documentElement.dataset.theme = "dark";
  }
} catch {
  // A missing or unreadable preference falls back to the default light theme.
}
