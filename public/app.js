const $ = id => document.getElementById(id);
const number = value => Number(value || 0).toLocaleString("ar");
const pageNames = ["dashboard","content","analytics","comments","planner","settings"];

function showPage(name) {
  if (!pageNames.includes(name)) name = "dashboard";
  document.querySelectorAll(".page").forEach(page => page.classList.toggle("active", page.id === "page-" + name));
  document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.page === name));
  $("page-title").textContent = document.getElementById("page-" + name).dataset.title;
  if (location.hash !== "#" + name) history.replaceState({}, "", "#" + name);
}
document.querySelectorAll("[data-page]").forEach(link => link.addEventListener("click", event => {
  event.preventDefault(); showPage(link.dataset.page);
}));
document.querySelectorAll("[data-go]").forEach(link => link.addEventListener("click", event => {
  event.preventDefault(); showPage(link.dataset.go);
}));
showPage(location.hash.slice(1) || "dashboard");

function setConnected(connected) {
  $("connection-label").textContent = connected ? "متصل بـ YouTube" : "غير متصل";
  $("connection-dot").classList.toggle("online", connected);
  $("connected-count")?.textContent;
  $("youtube-status").textContent = connected ? "متصل بحساب Google" : "لم يتم التحقق من الاتصال بعد";
  $("youtube-badge").textContent = connected ? "مرتبط" : "غير مربوط";
}
async function loadStatus() {
  try {
    const response = await fetch("/api/status");
    const data = await response.json();
    setConnected(Boolean(data.connected && data.connected.youtube));
  } catch (_) { setConnected(false); }
}
async function loadYouTubeChannel() {
  const button = $("load-youtube-channel");
  const output = $("youtube-channel-data");
  button.disabled = true;
  button.textContent = "جارٍ تحديث البيانات...";
  output.textContent = "";
  try {
    const response = await fetch("/api/youtube/channel");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر جلب بيانات القناة.");
    const views = number(data.views), subs = data.subscribers === null ? "مخفي" : number(data.subscribers);
    $("channel-title").textContent = data.title || "قناتك";
    $("channel-subtitle").textContent = data.customUrl || "تم جلب بيانات القناة بنجاح";
    $("metric-views").textContent = views;
    $("metric-subs").textContent = subs;
    $("metric-videos").textContent = number(data.videos);
    $("analytics-views").textContent = views;
    $("analytics-subs").textContent = subs;
    $("analytics-videos").textContent = number(data.videos);
    output.textContent = "تم تحديث بيانات قناتك من YouTube.";
    setConnected(true);
    button.textContent = "تحديث بيانات القناة";
  } catch (error) {
    output.textContent = error.message;
    button.textContent = "إعادة المحاولة";
    if (error.message.includes("غير متصل") || error.message.includes("أعد ربط")) setConnected(false);
  } finally { button.disabled = false; }
}
function renderPlan(plan) {
  const list = $("content-plan-list");
  const preview = $("dashboard-plan");
  const items = Array.isArray(plan.items) ? plan.items : [];
  list.innerHTML = "";
  preview.innerHTML = "";
  if (!items.length) {
    list.textContent = "لا توجد عناصر في الخطة حاليًا.";
    preview.textContent = "لا توجد عناصر مقترحة.";
    return;
  }
  items.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "plan-item";
    const idx = document.createElement("span"); idx.className = "plan-index"; idx.textContent = String(index + 1).padStart(2, "0");
    const body = document.createElement("div"); body.className = "plan-body";
    const meta = document.createElement("div"); meta.className = "plan-meta";
    const type = document.createElement("span"); type.className = "type-chip"; type.textContent = item.type || "محتوى";
    const lang = document.createElement("span"); lang.className = "lang-chip"; lang.textContent = item.language || "";
    const title = document.createElement("b"); title.textContent = item.title || "عنصر جديد";
    const desc = document.createElement("p"); desc.textContent = item.description || "";
    meta.append(type, lang); body.append(meta, title, desc); row.append(idx, body); list.appendChild(row);

    if (index < 3) {
      const small = document.createElement("div"); small.className = "preview-row";
      const n = document.createElement("span"); n.className = "preview-number"; n.textContent = String(index + 1).padStart(2, "0");
      const copy = document.createElement("span"); copy.className = "preview-copy";
      const b = document.createElement("b"); b.textContent = item.title || "محتوى مقترح";
      const s = document.createElement("small"); s.textContent = (item.type || "محتوى") + " · " + (item.language || "");
      copy.append(b, s); small.append(n, copy); preview.appendChild(small);
    }
  });
  if (plan.approved) {
    $("plan-state").textContent = "تم اعتماد الخطة";
    $("plan-state").classList.remove("pending");
    $("plan-message").textContent = "تم اعتماد الخطة في " + new Date(plan.approvedAt).toLocaleString("ar") + ". لم يبدأ النشر.";
    $("approve-plan").textContent = "الخطة معتمدة ✓";
    $("approve-plan").disabled = true;
  } else {
    $("plan-state").textContent = "بانتظار المراجعة";
    $("plan-message").textContent = "راجع المقترحات قبل الاعتماد. اعتماد الخطة لا يعني نشرها مباشرة.";
    $("approve-plan").textContent = "اعتماد الخطة";
    $("approve-plan").disabled = false;
  }
}
async function loadContentPlan() {
  try {
    const response = await fetch("/api/content-plan");
    const plan = await response.json();
    if (!response.ok) throw new Error(plan.error || "تعذر تحميل الخطة.");
    renderPlan(plan);
  } catch (error) {
    $("plan-message").textContent = error.message;
    $("content-plan-list").textContent = error.message;
    $("dashboard-plan").textContent = error.message;
  }
}
async function approveContentPlan() {
  const button = $("approve-plan");
  button.disabled = true;
  button.textContent = "جارٍ حفظ الموافقة...";
  try {
    const response = await fetch("/api/content-plan/approve", { method: "POST" });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "تعذر حفظ الموافقة.");
    renderPlan(result);
  } catch (error) {
    $("plan-message").textContent = error.message;
    button.disabled = false;
    button.textContent = "إعادة المحاولة";
  }
}
$("load-youtube-channel").addEventListener("click", loadYouTubeChannel);
$("approve-plan").addEventListener("click", approveContentPlan);
if (new URLSearchParams(location.search).get("youtube") === "connected") {
  history.replaceState({}, "", location.pathname + "#dashboard");
  $("youtube-channel-data").textContent = "تم ربط YouTube. جارٍ تحميل بيانات القناة...";
  loadYouTubeChannel();
}
loadStatus();
loadContentPlan();
