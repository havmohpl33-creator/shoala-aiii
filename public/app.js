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

fetch("/api/status").then(r=>r.json()).then(data=>{
  const count=Number(data.connected.youtube)+Number(data.connected.instagram);
  document.getElementById("connected-count").textContent=count+"/2";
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
document.getElementById("approve-plan").addEventListener("click",()=>{
  document.getElementById("plan-message").textContent="تم تسجيل موافقتك على الخطة التجريبية محليًا. النشر الفعلي غير مفعّل بعد.";
  document.getElementById("approve-plan").textContent="تمت الموافقة ✓";
});
