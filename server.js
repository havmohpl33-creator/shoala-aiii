const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const crypto = require("crypto");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const APP_BASE_URL = (process.env.APP_BASE_URL || "https://shoala-ai.onrender.com").replace(/\/$/, "");
const GOOGLE_REDIRECT_URI = `${APP_BASE_URL}/auth/google/callback`;
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly"
];

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || "change-this-before-production",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "Shoala AI" }));

app.get("/api/status", (req, res) => res.json({
  connected: {
    youtube: Boolean(req.session.youtubeTokens && req.session.youtubeTokens.access_token),
    instagram: false
  },
  note: "YouTube OAuth connection is stored in the current server session for initial testing."
}));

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
