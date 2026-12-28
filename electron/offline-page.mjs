const q = new URLSearchParams(location.search);
const url = q.get("url") ?? "";
document.getElementById("code").textContent = `(오류 ${q.get("code")})`;
if (/^https?:\/\//.test(url)) {
  document.getElementById("retry").href = url;
  // Reconnect by itself once the network is back.
  window.addEventListener("online", () => location.assign(url));
}
