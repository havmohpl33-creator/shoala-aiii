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
document.getElementById("approve-plan").addEventListener("click",()=>{
  document.getElementById("plan-message").textContent="تم تسجيل موافقتك على الخطة التجريبية محليًا. النشر الفعلي غير مفعّل بعد.";
  document.getElementById("approve-plan").textContent="تمت الموافقة ✓";
});
