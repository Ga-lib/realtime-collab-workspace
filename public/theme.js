// Runs before the first paint, so a saved theme does not flash.
try {
  const theme = localStorage.getItem("theme");
  if (theme) document.documentElement.dataset.theme = theme;
} catch {
  // Storage can be blocked. The system theme is used then.
}
