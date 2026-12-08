async function loadYouTubeChannel() {
  const button = document.getElementById("load-youtube-channel");
  const output = document.getElementById("youtube-channel-data");
  button.disabled = true;
  button.textContent = "جارٍ جلب البيانات...";
  output.textContent = "";
  try {
    const response = await fetch("/api/youtube/channel");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر جلب البيانات.");
    const number = value => Number(value || 0).toLocaleString("ar");
    output.innerHTML = "";
    const title = document.createElement("strong");
    title.textContent = data.title;
    output.appendChild(title);
    const details = document.createElement("p");
    details.textContent = "المشتركون: " + (data.subscribers === null ? "مخفي" : number(data.subscribers)) +
      " · المشاهدات: " + number(data.views) + " · الفيديوهات: " + number(data.videos);
    output.appendChild(details);
    button.textContent = "تحديث بيانات القناة";
  } catch (error) {
    output.textContent = error.message;
    button.textContent = "إعادة المحاولة";
  } finally {
    button.disabled = false;
  }
}

async function loadContentPlan() {
  const message = document.getElementById("plan-message");
  const button = document.getElementById("approve-plan");
  try {
    const response = await fetch("/api/content-plan");
    const plan = await response.json();
    if (!response.ok) throw new Error(plan.error || "تعذر تحميل الخطة.");
    if (plan.approved) {
      message.textContent = "تم اعتماد الخطة في " + new Date(plan.approvedAt).toLocaleString("ar") + ". لم يبدأ النشر؛ المحتوى يحتاج إلى التجهيز وصلاحيات النشر.";
      button.textContent = "الخطة معتمدة ✓";
      button.disabled = true;
      button.classList.add("approved");
    } else {
      message.textContent = "هذه خطة مقترحة من 4 عناصر. راجع العناوين قبل الاعتماد؛ لا يتم النشر تلقائيًا.";
      button.textContent = "اعتماد الخطة";
    }
  } catch (error) {
    message.textContent = error.message;
  }
}

async function approveContentPlan() {
  const button = document.getElementById("approve-plan");
  const message = document.getElementById("plan-message");
  button.disabled = true;
  button.textContent = "جارٍ حفظ الموافقة...";
  try {
    const response = await fetch("/api/content-plan/approve", { method: "POST" });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "تعذر حفظ الموافقة.");
    message.textContent = "تم حفظ موافقتك على الخطة. لم يتم نشر أي شيء؛ سنجهّز المحتوى قبل خطوة النشر.";
    button.textContent = "الخطة معتمدة ✓";
    button.classList.add("approved");
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
    button.textContent = "إعادة المحاولة";
  }
}

fetch("/api/status").then(r=>r.json()).then(data=>{
  document.getElementById("connected-count").textContent=(data.connected.youtube ? "1/1" : "0/1");
  if(data.connected.youtube){
    document.getElementById("youtube-status").textContent="متصل بحساب Google";
    document.getElementById("youtube-badge").textContent="مرتبط";
  }
}).catch(()=>{});

if(new URLSearchParams(location.search).get("youtube")==="connected"){
  history.replaceState({}, "", "/");
  const status=document.getElementById("youtube-status");
  if(status) status.textContent="تم ربط YouTube";
}

document.getElementById("load-youtube-channel").addEventListener("click", loadYouTubeChannel);
document.getElementById("approve-plan").addEventListener("click", approveContentPlan);
loadContentPlan();
