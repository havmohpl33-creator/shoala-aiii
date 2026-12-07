const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const path = require("path");
const app = express();
const PORT = process.env.PORT || 3000;
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || "change-this-before-production",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));
app.get("/api/health", (_req, res) => res.json({ ok: true, app: "Shoala AI" }));
app.get("/api/status", (_req, res) => res.json({
  connected: { youtube: false, instagram: false },
  note: "Connect official OAuth credentials to enable live data and publishing."
}));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`Shoala AI running on port ${PORT}`));
