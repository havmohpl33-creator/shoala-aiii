const $ = id => document.getElementById(id);
const number = value => Number(value || 0).toLocaleString("ar");
const pageNames = ["dashboard","content","analytics","comments","planner","settings"];

function showPage(name) {
  if (!pageNames.includes(name)) name = "dashboard";
  document.querySelectorAll(".page").forEach(page => page.classList.toggle("active", page.id === "page-" + name));
  document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.page === name));
  $("page-title").textContent = document.getElementById("page-" + name).dataset.title;
  if (location.hash !== "#" + name) history.replaceState({}, "", "#" + name);
  if (name === "content") loadVideos();
  if (name === "comments") loadComments();
  if (name === "analytics") loadAnalytics();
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
  $("youtube-status").textContent = connected ? "متصل بحساب Google" : "لم يتم التحقق من الاتصال بعد";
  $("youtube-badge").textContent = connected ? "مرتبط" : "غير مربوط";
}

async function loadVideos() {
  const box = $("videos-list"); if (!box) return;
  box.textContent = "جارٍ تحميل الفيديوهات...";
  try {
    const r = await fetch("/api/youtube/videos"); const d = await r.json();
    if (!r.ok) throw new Error(d.error || "تعذر تحميل الفيديوهات.");
    box.innerHTML = "";
    if (!d.items.length) { box.textContent = "لا توجد فيديوهات منشورة بعد."; return; }
    d.items.forEach(v => {
      const row = document.createElement("article"); row.className = "plan-item";
      const body = document.createElement("div"); body.className = "plan-body";
      const title = document.createElement("b"); title.textContent = v.snippet?.title || "فيديو";
      const meta = document.createElement("p");
      const scheduledText = v.status?.publishAt ? " · موعد النشر: " + new Date(v.status.publishAt).toLocaleString("ar") : "";
      meta.textContent = "المشاهدات: " + number(v.statistics?.viewCount) + " · الحالة: " + (v.status?.privacyStatus || "—") + scheduledText;
      const link = document.createElement("a"); link.href = "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id); link.target = "_blank"; link.rel = "noopener"; link.textContent = "فتح الفيديو";
      body.append(title, meta, link);
      if (v.status?.privacyStatus === "private") {
        const publish = document.createElement("button"); publish.type = "button"; publish.className = "outline-btn"; publish.textContent = "نشر علنًا بعد الموافقة";
        publish.addEventListener("click", async () => {
          if (!confirm("هل تريد نشر هذا الفيديو علنًا الآن؟")) return;
          publish.disabled = true; publish.textContent = "جارٍ النشر...";
          try {
            const pr = await fetch("/api/youtube/videos/" + encodeURIComponent(v.id) + "/publish", {method:"POST"});
            const pd = await pr.json(); if (!pr.ok) throw new Error(pd.error || "تعذر النشر.");
            publish.textContent = "تم النشر ✓"; loadVideos();
          } catch(err) { alert(err.message); publish.disabled = false; publish.textContent = "إعادة المحاولة"; }
        });
        body.append(publish);
      }
      row.append(body); box.append(row);
    });
  } catch(e) { box.textContent = e.message; }
}
async function loadComments() {
  const box = $("comments-list"); if (!box) return;
  box.textContent = "جارٍ تحميل التعليقات...";
  try {
    const r = await fetch("/api/youtube/comments"); const d = await r.json();
    if (!r.ok) throw new Error(d.error || "تعذر تحميل التعليقات.");
    box.innerHTML = "";
    if (!d.items.length) { box.textContent = "لا توجد تعليقات ظاهرة حاليًا."; return; }
    d.items.forEach(thread => {
      const c = thread.snippet?.topLevelComment;
      const row = document.createElement("article"); row.className = "plan-item";
      const body = document.createElement("div"); body.className = "plan-body";
      const author = document.createElement("b"); author.textContent = c?.snippet?.authorDisplayName || "مشاهد";
      const message = document.createElement("p"); message.textContent = c?.snippet?.textDisplay || "";
      const form = document.createElement("form"); form.style.marginTop = "10px";
      const input = document.createElement("input"); input.name = "reply"; input.required = true; input.placeholder = "اكتب ردك"; input.style.padding = "10px"; input.style.width = "70%";
      const btn = document.createElement("button"); btn.type = "submit"; btn.className = "outline-btn"; btn.textContent = "إرسال الرد";
      form.append(input, btn);
      form.addEventListener("submit", async ev => {
        ev.preventDefault(); btn.disabled = true;
        try {
          const rr = await fetch("/api/youtube/comments/" + encodeURIComponent(c.id) + "/reply", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:input.value})});
          const result = await rr.json(); if(!rr.ok) throw new Error(result.error || "فشل إرسال الرد.");
          input.value = ""; btn.textContent = "تم الرد ✓";
        } catch(err) { alert(err.message); btn.disabled = false; }
      });
      body.append(author, message, form); row.append(body); box.append(row);
    });
  } catch(e) { box.textContent = e.message; }
}
async function uploadVideo(event) {
  event.preventDefault();
  const form = event.currentTarget, feedback = $("upload-feedback"), button = form.querySelector("button[type=submit]");
  button.disabled = true; feedback.textContent = "جارٍ رفع الفيديو كخاص...";
  try {
    const formData = new FormData(form);
    const scheduledValue = form.elements.publishAt?.value;
    if (scheduledValue) formData.set("publishAt", new Date(scheduledValue).toISOString());
    else formData.delete("publishAt");
    const r = await fetch("/api/youtube/upload", {method:"POST",body:formData});
    const d = await r.json(); if(!r.ok) throw new Error(d.error || "تعذر رفع الفيديو.");
    feedback.textContent = d.message || "تم الرفع كخاص.";
    form.reset(); loadVideos();
  } catch(e) { feedback.textContent = e.message; }
  finally { button.disabled = false; }
}

async function generateAnimatedShort(item, container, button) {
  if (!confirm("سيتم إنشاء مقطع عمودي مدته 15 ثانية عبر Runway. قد يستهلك نحو 45 رصيدًا من Runway حسب سعر نموذج 720p. هل تريد المتابعة؟")) return;
  button.disabled = true;
  button.textContent = "جارٍ بدء التوليد...";
  const status = document.createElement("p"); status.className = "muted-note"; status.textContent = "جارٍ إرسال طلب إنشاء الفيديو...";
  container.append(status);
  try {
    const start = await fetch("/api/ai/video/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: item.title, description: item.description, language: item.language })
    });
    const started = await start.json();
    if (!start.ok) throw new Error(started.error || "تعذر بدء التوليد.");
    const taskId = started.taskId;
    status.textContent = "تم بدء التوليد. قد يستغرق عدة دقائق...";
    let finished = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const check = await fetch("/api/ai/video/" + encodeURIComponent(taskId));
      const state = await check.json();
      if (!check.ok) throw new Error(state.error || "تعذر متابعة حالة التوليد.");
      if (state.ready) { finished = true; break; }
      if (state.failed) throw new Error("لم ينجح مزود الفيديو في إنشاء المقطع. يمكنك المحاولة لاحقًا.");
      status.textContent = "الفيديو قيد الإنشاء... (" + (attempt + 1) + "/60)";
    }
    if (!finished) throw new Error("استغرق التوليد وقتًا أطول من المتوقع. أعد فتح المخطط وتحقق من حالة المهمة لاحقًا.");
    status.textContent = "اكتمل المقطع. اختر رفعه كخاص أو جدولته بعد مراجعتك.";
    const scheduleLabel = document.createElement("label");
    scheduleLabel.textContent = "موعد النشر (اختياري)";
    const schedule = document.createElement("input");
    schedule.type = "datetime-local"; schedule.style.display = "block"; schedule.style.width = "100%"; schedule.style.margin = "8px 0"; schedule.style.padding = "10px";
    scheduleLabel.append(schedule);
    const upload = document.createElement("button");
    upload.type = "button"; upload.className = "outline-btn"; upload.textContent = "رفع إلى YouTube كخاص";
    upload.addEventListener("click", async () => {
      if (!confirm(schedule.value ? "هل تريد رفع المقطع وجدولته في الموعد المحدد؟" : "هل تريد رفع المقطع إلى قناتك كفيديو خاص؟")) return;
      upload.disabled = true; upload.textContent = "جارٍ الرفع...";
      try {
        const payload = {};
        if (schedule.value) payload.publishAt = new Date(schedule.value).toISOString();
        const response = await fetch("/api/ai/video/" + encodeURIComponent(taskId) + "/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "تعذر رفع المقطع.");
        status.textContent = result.message + " رابط الفيديو: https://www.youtube.com/watch?v=" + result.videoId;
        upload.textContent = "تم الرفع ✓";
        loadVideos();
      } catch (error) {
        status.textContent = error.message;
        upload.disabled = false; upload.textContent = "إعادة محاولة الرفع";
      }
    });
    container.append(scheduleLabel, upload);
    button.textContent = "تم إنشاء المقطع";
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false; button.textContent = "إعادة المحاولة";
  }
}

async function loadAnalytics() {
  const box = $("analytics-daily"), feedback = $("analytics-feedback");
  if (!box || !feedback) return;
  box.textContent = "";
  feedback.textContent = "جارٍ تحميل آخر 28 يومًا...";
  try {
    const response = await fetch("/api/youtube/analytics");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر تحميل التحليلات.");
    if (!Array.isArray(data.rows) || !data.rows.length) {
      feedback.textContent = "لا توجد بيانات يومية متاحة في هذه الفترة.";
      return;
    }
    const maxViews = Math.max(1, ...data.rows.map(row => Number(row.views || 0)));
    data.rows.forEach(row => {
      const line = document.createElement("div"); line.className = "analytics-row";
      const date = document.createElement("span"); date.className = "analytics-date"; date.textContent = row.day || "";
      const track = document.createElement("div"); track.className = "analytics-track";
      const bar = document.createElement("span"); bar.style.width = Math.max(2, Number(row.views || 0) / maxViews * 100) + "%";
      track.append(bar);
      const value = document.createElement("b"); value.className = "analytics-value"; value.textContent = number(row.views);
      const subs = document.createElement("small"); subs.className = "analytics-subs"; subs.textContent = "+" + number(row.subscribersGained || 0) + " مشترك";
      line.append(date, track, value, subs); box.append(line);
    });
    feedback.textContent = "الفترة: " + data.startDate + " إلى " + data.endDate + " · " + data.rows.length + " يومًا.";
  } catch (error) {
    feedback.textContent = error.message;
  }
}

async function loadRunwayStatus() {
  const target = $("runway-status");
  if (!target) return;
  try {
    const response = await fetch("/api/ai/status");
    const data = await response.json();
    target.textContent = data.videoGeneration?.configured ? "مفعّل ✓" : "غير مفعّل — يحتاج مفتاح Runway API";
    target.style.color = data.videoGeneration?.configured ? "var(--green)" : "var(--amber)";
  } catch (_) {
    target.textContent = "تعذر التحقق من الإعداد";
  }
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
    meta.append(type, lang); body.append(meta, title, desc);
    if (String(item.type || "").includes("منشور")) {
      const copy = document.createElement("button");
      copy.type = "button"; copy.className = "outline-btn"; copy.textContent = "نسخ نص المنشور";
      copy.addEventListener("click", async () => {
        const postText = item.title + "\n\n" + item.description + "\n\nتابع قناة رماد DH للمزيد من معلومات النجاة والتوعية.";
        try { await navigator.clipboard.writeText(postText); copy.textContent = "تم النسخ ✓"; }
        catch (_) { copy.textContent = "تعذر النسخ"; }
      });
      body.append(copy);
    } else if (String(item.type || "").includes("فيديو")) {
      const details = document.createElement("details"); details.className = "script-draft";
      const summary = document.createElement("summary"); summary.textContent = "قالب نص أولي للفيديو";
      const script = document.createElement("pre");
      script.textContent = item.language === "EN"
        ? "HOOK (0–5s): Start with a clear question about: " + item.title + "\n\nINTRO (5–12s): Explain why this information matters. " + item.description + "\n\nMAIN (12–45s): Present three short, clearly illustrated points. Keep each point practical and avoid unsupported claims.\n\nSAFETY NOTE: Remind viewers to follow local emergency guidance and seek qualified help when needed.\n\nCLOSING: Ask viewers to save and share the video."
        : "الافتتاحية (0–5 ثوانٍ): ابدأ بسؤال يشد الانتباه حول: " + item.title + "\n\nالمقدمة (5–12 ثانية): وضّح أهمية المعلومة. " + item.description + "\n\nالمحتوى (12–45 ثانية): اعرض ثلاث نقاط قصيرة برسوم توضيحية، مع خطوات عملية واضحة.\n\nتنبيه السلامة: لا تقدّم معلومات غير مؤكدة، وذكّر المشاهد باتباع إرشادات الجهات المختصة عند الطوارئ.\n\nالخاتمة: اطلب من المشاهد حفظ الفيديو ومشاركته.";
      details.append(summary, script); body.append(details);
      const generate = document.createElement("button");
      generate.type = "button"; generate.className = "primary-btn"; generate.style.marginTop = "10px";
      generate.textContent = "إنشاء مقطع أنيميشن 15 ثانية";
      generate.addEventListener("click", () => generateAnimatedShort(item, body, generate));
      body.append(generate);
    }
    row.append(idx, body); list.appendChild(row);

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

$("refresh-videos")?.addEventListener("click", loadVideos);
$("refresh-comments")?.addEventListener("click", loadComments);
$("refresh-analytics")?.addEventListener("click", loadAnalytics);
$("video-upload-form")?.addEventListener("submit", uploadVideo);
loadStatus();
loadRunwayStatus();
loadContentPlan();

