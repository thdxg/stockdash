const $ = (id) => document.getElementById(id);
const s = await window.desktop.get();

$("site").value = s.site ?? "";
$("shortcut").checked = s.shortcut;
$("shortcut-label").textContent = s.shortcutLabel;
$("auto").checked = s.autoStart;
$("auto-row").hidden = !s.canAutoStart;
$("clear-row").hidden = !s.hasToken;
if (s.hasToken) $("token").placeholder = "저장됨 (바꿀 때만 입력)";
if (!s.canEncrypt) {
  $("token").disabled = true;
  $("token-help").textContent = "이 컴퓨터에서는 토큰을 암호화해 저장할 수 없어 알림을 쓸 수 없습니다.";
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("error").textContent = "";
  const r = await window.desktop.save({ site: $("site").value, token: $("token").value, clearToken: $("clear").checked, shortcut: $("shortcut").checked, autoStart: $("auto").checked });
  if (r?.error) $("error").textContent = r.error;
});
