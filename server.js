const express = require("express");
const helmet = require("helmet");
const crypto = require("crypto");
const path = require("path");
const multer = require("multer");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const APP_BASE_URL = (process.env.APP_BASE_URL || "https://shoala-ai.onrender.com").replace(/\/$/, "");
const GOOGLE_REDIRECT_URI = `${APP_BASE_URL}/auth/google/callback`;
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl"
];

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());
// Encrypted cookie-backed sessions survive app restarts without a separate paid session database.
const sessionSecret = process.env.SESSION_SECRET;
if (process.env.NODE_ENV === "production" && (!sessionSecret || sessionSecret.length < 32)) {
  throw new Error("SESSION_SECRET must be configured with at least 32 characters.");
}
const SESSION_KEY = crypto.scryptSync(sessionSecret || "local-development-only-secret", "shoala-ai-session-v1", 32);
const SESSION_COOKIE = "shoala_session";
const SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function sealSession(sessionData) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", SESSION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(sessionData), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

function openSession(value) {
  try {
    const [ivPart, tagPart, dataPart] = String(value || "").split(".");
    if (!ivPart || !tagPart || !dataPart) return {};
    const decipher = crypto.createDecipheriv("aes-256-gcm", SESSION_KEY, Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]);
    const parsed = JSON.parse(decrypted.toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

app.use((req, res, next) => {
  const cookies = Object.fromEntries(String(req.headers.cookie || "").split(";").map(part => part.trim()).filter(Boolean).map(part => {
    const index = part.indexOf("=");
    return index < 0 ? [part, ""] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
  req.session = openSession(cookies[SESSION_COOKIE]);
  let saved = false;
  const save = callback => {
    try {
      const value = sealSession(req.session);
      if (value.length > 3800) throw new Error("Session data exceeds safe cookie size.");
      res.cookie(SESSION_COOKIE, value, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE
      });
      saved = true;
      if (callback) callback();
    } catch (err) {
      console.error("Session save failed:", err.message);
      if (callback) callback(err);
    }
  };
  req.session.save = callback => save(callback);
  const originalEnd = res.end;
  res.end = function (...args) {
    if (!saved && !res.headersSent) save();
    return originalEnd.apply(this, args);
  };
  next();
});
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "Shoala AI" }));
app.get("/api/ai/status", (_req, res) => res.json({
  videoGeneration: {
    provider: "Runway",
    configured: Boolean(process.env.RUNWAYML_API_SECRET)
  }
}));

app.get("/api/status", (req, res) => res.json({
  connected: {
    youtube: Boolean(req.session.youtubeTokens && req.session.youtubeTokens.access_token)
  },
  note: "YouTube OAuth tokens are stored in an encrypted, secure, HTTP-only session cookie."
}));

const DEFAULT_CONTENT_PLAN = [
  { id: "video-ar", type: "فيديو توعوي", language: "AR", title: "ماذا تفعل إذا ضللت طريقك في البرية؟", description: "خطوات عملية للنجاة وطلب المساعدة.", format: "أنيميشن ورسوم توضيحية" },
  { id: "video-en", type: "فيديو معلوماتي", language: "EN", title: "How to Build an Emergency Shelter", description: "Basic shelter principles and safety considerations.", format: "Animation and illustrations" },
  { id: "post-ar", type: "منشور توعوي", language: "AR", title: "3 أشياء احتفظ بها في حقيبة الطوارئ", description: "معلومة مختصرة مع قائمة أساسية للطوارئ.", format: "منشور توضيحي" },
  { id: "post-en", type: "منشور معلوماتي", language: "EN", title: "A Simple Rule for Staying Safe Outdoors", description: "Share one practical outdoor safety reminder.", format: "Illustrated post" }
];

app.get("/api/content-plan", (req, res) => {
  if (!req.session.contentPlan) {
    req.session.contentPlan = {
      items: DEFAULT_CONTENT_PLAN.map(item => ({ ...item })),
      approved: false,
      approvedAt: null
    };
  }
  res.json(req.session.contentPlan);
});

app.post("/api/content-plan/approve", async (req, res) => {
  if (!req.session.contentPlan) {
    req.session.contentPlan = {
      items: DEFAULT_CONTENT_PLAN.map(item => ({ ...item })),
      approved: false,
      approvedAt: null
    };
  }
  req.session.contentPlan.approved = true;
  req.session.contentPlan.approvedAt = new Date().toISOString();
  try {
    await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
    res.json({ ok: true, ...req.session.contentPlan });
  } catch (err) {
    console.error("Content plan approval save failed:", err.message);
    res.status(500).json({ error: "تعذر حفظ الموافقة. حاول مرة أخرى." });
  }
});

app.get("/api/youtube/channel", async (req, res) => {
  const tokens = req.session.youtubeTokens;
  if (!tokens || !tokens.access_token) {
    return res.status(401).json({ error: "حساب YouTube غير متصل. أعد الربط أولًا." });
  }

  try {
    let accessToken = tokens.access_token;
    if (tokens.expiry_date && Date.now() >= tokens.expiry_date - 60000) {
      if (!tokens.refresh_token) {
        return res.status(401).json({ error: "انتهت صلاحية الاتصال. أعد ربط YouTube." });
      }
      const refreshResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          refresh_token: tokens.refresh_token,
          grant_type: "refresh_token"
        })
      });
      const refreshed = await refreshResponse.json();
      if (!refreshResponse.ok || !refreshed.access_token) {
        console.error("Google token refresh failed:", refreshed.error || refreshResponse.status);
        return res.status(401).json({ error: "تعذر تجديد الاتصال. أعد ربط YouTube." });
      }
      accessToken = refreshed.access_token;
      req.session.youtubeTokens = {
        ...tokens,
        access_token: accessToken,
        expiry_date: Date.now() + Number(refreshed.expires_in || 3600) * 1000
      };
      await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
    }

    const response = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const result = await response.json();
    if (!response.ok) {
      console.error("YouTube channel API failed:", result.error?.status || response.status);
      return res.status(response.status === 401 ? 401 : 502).json({
        error: response.status === 401 ? "انتهت صلاحية الاتصال. أعد ربط YouTube." : "تعذر جلب بيانات القناة. تحقق من تفعيل YouTube Data API."
      });
    }
    if (!result.items || !result.items.length) {
      return res.status(404).json({ error: "لم نعثر على قناة YouTube مرتبطة بهذا الحساب." });
    }

    const channel = result.items[0];
    res.json({
      title: channel.snippet?.title || "قناتك",
      customUrl: channel.snippet?.customUrl || null,
      subscribers: channel.statistics?.hiddenSubscriberCount ? null : channel.statistics?.subscriberCount || "0",
      views: channel.statistics?.viewCount || "0",
      videos: channel.statistics?.videoCount || "0"
    });
  } catch (err) {
    console.error("YouTube channel fetch error:", err.message);
    res.status(500).json({ error: "حدث خطأ أثناء جلب بيانات القناة." });
  }
});


async function refreshYouTubeAccessToken(req) {
  const tokens = req.session.youtubeTokens;
  if (!tokens?.refresh_token) throw Object.assign(new Error("انتهت صلاحية الاتصال. أعد ربط YouTube."), { status: 401 });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token"
    })
  });
  const refreshed = await response.json().catch(() => ({}));
  if (!response.ok || !refreshed.access_token) {
    console.error("Google token refresh failed:", refreshed.error || response.status);
    throw Object.assign(new Error("تعذر تجديد الاتصال. أعد ربط YouTube."), { status: 401 });
  }
  req.session.youtubeTokens = {
    ...tokens,
    access_token: refreshed.access_token,
    expiry_date: Date.now() + Number(refreshed.expires_in || 3600) * 1000
  };
  await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
  return refreshed.access_token;
}

async function youtubeRequest(req, url, options = {}) {
  let tokens = req.session.youtubeTokens;
  if (!tokens?.access_token) throw Object.assign(new Error("حساب YouTube غير متصل. أعد الربط أولًا."), { status: 401 });
  let accessToken = tokens.access_token;
  if (tokens.expiry_date && Date.now() >= tokens.expiry_date - 60000) {
    accessToken = await refreshYouTubeAccessToken(req);
  }
  const send = token => fetch(url, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) } });
  let response = await send(accessToken);
  if (response.status === 401 && req.session.youtubeTokens?.refresh_token && accessToken === tokens.access_token) {
    accessToken = await refreshYouTubeAccessToken(req);
    response = await send(accessToken);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error?.message || "تعذر تنفيذ طلب YouTube."), { status: response.status });
  return data;
}

app.get("/api/youtube/analytics", async (req, res) => {
  try {
    const end = new Date();
    end.setUTCDate(end.getUTCDate() - 1);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 27);
    const date = value => value.toISOString().slice(0, 10);
    const params = new URLSearchParams({
      ids: "channel==MINE",
      startDate: date(start),
      endDate: date(end),
      metrics: "views,estimatedMinutesWatched,averageViewDuration,subscribersGained",
      dimensions: "day",
      sort: "day"
    });
    const report = await youtubeRequest(req, "https://youtubeanalytics.googleapis.com/v2/reports?" + params.toString());
    const headers = (report.columnHeaders || []).map(header => header.name);
    const rows = (report.rows || []).map(row => Object.fromEntries(headers.map((key, index) => [key, row[index]])));
    res.json({ startDate: date(start), endDate: date(end), headers, rows });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "تعذر تحميل تحليلات القناة." });
  }
});

async function runwayRequest(url, options = {}) {
  const apiKey = process.env.RUNWAYML_API_SECRET;
  if (!apiKey) throw Object.assign(new Error("تكامل توليد الفيديو غير مفعّل. أضف RUNWAYML_API_SECRET في إعدادات Render."), { status: 503 });
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "X-Runway-Version": "2024-11-06",
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Runway API request failed:", response.status, data.error || data.message || "unknown");
    throw Object.assign(new Error(data.error || data.message || "تعذر توليد الفيديو عبر Runway."), { status: response.status });
  }
  return data;
}

app.post("/api/ai/video/generate", async (req, res) => {
  try {
    if (!req.session.contentPlan?.approved) {
      return res.status(403).json({ error: "اعتمد خطة المحتوى أولًا قبل إنشاء الفيديو." });
    }
    const title = String(req.body?.title || "").trim().slice(0, 100);
    const description = String(req.body?.description || "").trim().slice(0, 500);
    if (!title) return res.status(400).json({ error: "عنوان الفيديو مطلوب." });
    const promptText = [
      "Create a coherent 15-second vertical 2D animated educational short for a YouTube Shorts channel about survival, safety and practical awareness.",
      `Topic: ${title}. ${description}`,
      "Use clean illustrated animation, consistent characters and objects, clear visual storytelling, calm informative tone, readable visual actions, smooth camera movement.",
      "Do not show written words, subtitles, logos, watermarks, gore, dangerous stunts, or instructions that encourage unsafe behavior."
    ].join(" ");
    const task = await runwayRequest("https://api.dev.runwayml.com/v1/text_to_video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "grok_imagine_1_5_lite",
        promptText: promptText.slice(0, 1000),
        ratio: "720:1280",
        resolution: "720p",
        duration: 15
      })
    });
    const taskId = task.id;
    if (!taskId) throw Object.assign(new Error("لم يُرجع مزود الفيديو رقم المهمة."), { status: 502 });
    req.session.runwayTasks = Array.isArray(req.session.runwayTasks) ? req.session.runwayTasks : [];
    req.session.runwayTasks = [...req.session.runwayTasks.filter(item => item.id !== taskId), { id: taskId, title, description: description.slice(0, 160), createdAt: new Date().toISOString() }].slice(-4);
    await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
    res.json({ ok: true, taskId, status: task.status || "PENDING", duration: 15, resolution: "720p" });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "تعذر بدء توليد الفيديو." });
  }
});

app.get("/api/ai/video/:taskId", async (req, res) => {
  try {
    const taskId = String(req.params.taskId || "");
    if (!Array.isArray(req.session.runwayTasks) || !req.session.runwayTasks.some(item => item.id === taskId)) {
      return res.status(404).json({ error: "مهمة الفيديو غير موجودة في جلسة العمل هذه." });
    }
    const task = await runwayRequest("https://api.dev.runwayml.com/v1/tasks/" + encodeURIComponent(taskId));
    res.json({
      taskId,
      status: task.status || "UNKNOWN",
      ready: task.status === "SUCCEEDED" && Array.isArray(task.output) && task.output.length > 0,
      failed: ["FAILED", "CANCELED"].includes(task.status)
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "تعذر التحقق من حالة الفيديو." });
  }
});

app.post("/api/ai/video/:taskId/upload", async (req, res) => {
  try {
    const taskId = String(req.params.taskId || "");
    const savedTask = Array.isArray(req.session.runwayTasks) && req.session.runwayTasks.find(item => item.id === taskId);
    if (!savedTask) return res.status(404).json({ error: "مهمة الفيديو غير موجودة في جلسة العمل هذه." });
    const task = await runwayRequest("https://api.dev.runwayml.com/v1/tasks/" + encodeURIComponent(taskId));
    if (task.status !== "SUCCEEDED" || !Array.isArray(task.output) || !task.output[0]) {
      return res.status(409).json({ error: "الفيديو لم يكتمل بعد." });
    }
    const videoResponse = await fetch(task.output[0]);
    if (!videoResponse.ok) throw Object.assign(new Error("تعذر تنزيل الفيديو النهائي من مزود التوليد."), { status: 502 });
    const videoBuffer = Buffer.from(await videoResponse.arrayBuffer());
    if (!videoBuffer.length || videoBuffer.length > 100 * 1024 * 1024) {
      return res.status(413).json({ error: "حجم الفيديو الناتج يتجاوز الحد الآمن للرفع." });
    }
    const boundary = "shoala_" + crypto.randomBytes(12).toString("hex");
    const title = String(req.body?.title || savedTask.title || "فيديو توعوي").trim().slice(0, 100);
    const description = String(req.body?.description || savedTask.description || "").trim().slice(0, 5000);
    const scheduledAtInput = String(req.body?.publishAt || "").trim();
    const uploadStatus = { privacyStatus: "private" };
    if (scheduledAtInput) {
      if (!req.session.contentPlan?.approved) return res.status(403).json({ error: "اعتمد خطة المحتوى أولًا قبل الجدولة." });
      const scheduledAt = new Date(scheduledAtInput);
      if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now() + 10 * 60 * 1000) {
        return res.status(400).json({ error: "اختر موعدًا مستقبليًا لا يقل عن 10 دقائق من الآن." });
      }
      uploadStatus.publishAt = scheduledAt.toISOString();
    }
    const metadata = {
      snippet: { title, description, categoryId: "27" },
      status: uploadStatus
    };
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`),
      videoBuffer,
      Buffer.from(`\r\n--${boundary}--`)
    ]);
    const uploaded = await youtubeRequest(req, "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body
    });
    res.json({
      ok: true,
      videoId: uploaded.id,
      message: uploadStatus.publishAt
        ? "تم رفع الفيديو وجدولته على YouTube للموعد المحدد."
        : "تم رفع الفيديو إلى قناتك كخاص. راجعه قبل نشره."
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || "تعذر رفع الفيديو الناتج إلى YouTube." });
  }
});

app.get("/api/youtube/videos", async (req, res) => {
  try {
    const channel = await youtubeRequest(req, "https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true");
    const playlistId = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) return res.json({ items: [] });
    const playlist = await youtubeRequest(req, `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(playlistId)}&maxResults=25`);
    const ids = (playlist.items || []).map(x => x.contentDetails?.videoId).filter(Boolean);
    if (!ids.length) return res.json({ items: [] });
    const details = await youtubeRequest(req, `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,status&id=${ids.join(",")}`);
    res.json({ items: details.items || [] });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.get("/api/youtube/comments", async (req, res) => {
  try {
    const channel = await youtubeRequest(req, "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true");
    const channelId = channel.items?.[0]?.id;
    if (!channelId) return res.json({ items: [] });
    const data = await youtubeRequest(req, `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&allThreadsRelatedToChannelId=${encodeURIComponent(channelId)}&maxResults=50&order=time&textFormat=plainText`);
    res.json({ items: data.items || [] });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.post("/api/youtube/comments/:commentId/reply", async (req, res) => {
  try {
    const textOriginal = String(req.body?.text || "").trim();
    if (!textOriginal || textOriginal.length > 10000) return res.status(400).json({ error: "اكتب ردًا صالحًا." });
    const data = await youtubeRequest(req, "https://www.googleapis.com/youtube/v3/comments?part=snippet", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snippet: { parentId: req.params.commentId, textOriginal } })
    });
    res.json({ ok: true, item: data });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.post("/api/youtube/upload", upload.single("video"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "اختر ملف فيديو أولًا." });
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    if (!title) return res.status(400).json({ error: "عنوان الفيديو مطلوب." });
    const publishAtInput = String(req.body.publishAt || "").trim();
    const videoStatus = { privacyStatus: "private" };
    if (publishAtInput) {
      if (!req.session.contentPlan?.approved) {
        return res.status(403).json({ error: "اعتمد خطة المحتوى أولًا قبل جدولة النشر." });
      }
      const publishAt = new Date(publishAtInput);
      if (!Number.isFinite(publishAt.getTime()) || publishAt.getTime() < Date.now() + 10 * 60 * 1000) {
        return res.status(400).json({ error: "اختر موعدًا مستقبليًا لا يقل عن 10 دقائق من الآن." });
      }
      videoStatus.publishAt = publishAt.toISOString();
    }
    const boundary = "shoala_" + crypto.randomBytes(12).toString("hex");
    const metadata = { snippet: { title: title.slice(0, 100), description: description.slice(0, 5000), categoryId: "27" }, status: videoStatus };
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${req.file.mimetype || "application/octet-stream"}\r\n\r\n`),
      req.file.buffer,
      Buffer.from(`\r\n--${boundary}--`)
    ]);
    const data = await youtubeRequest(req, "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body
    });
    res.json({
      ok: true,
      video: data,
      message: videoStatus.publishAt
        ? "تم رفع الفيديو وجدولته على YouTube للموعد المحدد."
        : "تم رفع الفيديو كخاص. لن يصبح عامًا إلا بعد موافقة النشر."
    });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.post("/api/youtube/videos/:videoId/publish", async (req, res) => {
  try {
    if (!req.session.contentPlan?.approved) return res.status(403).json({ error: "اعتمد خطة المحتوى أولًا قبل النشر." });
    const current = await youtubeRequest(req, `https://www.googleapis.com/youtube/v3/videos?part=status&id=${encodeURIComponent(req.params.videoId)}`);
    const video = current.items?.[0];
    if (!video) return res.status(404).json({ error: "الفيديو غير موجود." });
    const updated = await youtubeRequest(req, "https://www.googleapis.com/youtube/v3/videos?part=status", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: video.id, status: { ...video.status, privacyStatus: "public" } })
    });
    res.json({ ok: true, video: updated });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

app.get("/auth/google", (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(503).send("إعداد Google OAuth غير مكتمل. أضف GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET في إعدادات Render.");
  }

  const state = crypto.randomBytes(32).toString("hex");
  res.cookie("shoala_oauth_state", state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60 * 1000
  });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent",
    state
  }).toString();

  res.redirect(authUrl.toString());
});

app.get("/auth/google/callback", async (req, res) => {
  const { code, state, error } = req.query;
  const cookies = Object.fromEntries(
    String(req.headers.cookie || "")
      .split(";")
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const index = part.indexOf("=");
        return index < 0
          ? [part, ""]
          : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
  const savedState = cookies.shoala_oauth_state;
  res.clearCookie("shoala_oauth_state", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/"
  });

  if (error) return res.status(400).send("تم إلغاء ربط YouTube أو رفض الإذن من Google.");
  if (!code || !state || !savedState || state !== savedState) {
    return res.status(400).send("تعذر التحقق من طلب تسجيل الدخول. ارجع إلى شعلة AI وحاول مجددًا.");
  }

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code"
      })
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.access_token) {
      console.error("Google token exchange failed:", tokens.error || tokenResponse.status);
      return res.status(502).send("لم يكتمل الربط مع Google. تحقق من إعدادات OAuth ثم حاول مجددًا.");
    }

    req.session.youtubeTokens = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || req.session.youtubeTokens?.refresh_token || null,
      expiry_date: Date.now() + (Number(tokens.expires_in || 3600) * 1000),
      scope: tokens.scope || ""
    };
    req.session.save(err => {
      if (err) return res.status(500).send("تمت المصادقة لكن تعذر حفظ حالة الاتصال. حاول مجددًا.");
      res.redirect("/?youtube=connected");
    });
  } catch (err) {
    console.error("Google OAuth callback error:", err.message);
    res.status(500).send("حدث خطأ أثناء إكمال ربط YouTube.");
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`Shoala AI running on port ${PORT}`));