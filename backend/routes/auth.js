const express = require("express");
const fs = require("fs");
const path = require("path");
const router = express.Router();

// ──────────────────────────────────────────────
// Persistent token store (survives server restarts)
// ──────────────────────────────────────────────
const TOKEN_FILE = path.join(__dirname, "..", ".tokens.json");

let tokens = { access_token: null, refresh_token: null, expires_at: null };

function loadTokens() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf-8"));
      console.log("[auth] Tokens loaded from disk.");
    }
  } catch {
    console.warn("[auth] Could not read token file, starting fresh.");
  }
}

function saveTokens() {
  try {
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
  } catch (err) {
    console.error("[auth] Failed to save tokens:", err.message);
  }
}

// Load on startup
loadTokens();

const WHOOP_AUTH_URL = "https://api.prod.whoop.com/oauth/oauth2/auth";
const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
const SCOPES =
  "read:recovery read:sleep read:workout read:cycles read:body_measurement offline";

// GET /auth/whoop — Redirect to Whoop authorization
router.get("/whoop", (_req, res) => {
  const params = new URLSearchParams({
    client_id: process.env.WHOOP_CLIENT_ID,
    redirect_uri: process.env.WHOOP_REDIRECT_URI,
    response_type: "code",
    scope: SCOPES,
    state: "whoop-dashboard",
  });
  res.redirect(`${WHOOP_AUTH_URL}?${params.toString()}`);
});

// GET /auth/callback — Exchange code for tokens
router.get("/callback", async (req, res) => {
  const { code } = req.query;
  if (!code) {
    return res.redirect(
      `${process.env.FRONTEND_URL}?auth=error&reason=no_code`
    );
  }

  try {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: process.env.WHOOP_CLIENT_ID,
      client_secret: process.env.WHOOP_CLIENT_SECRET,
      redirect_uri: process.env.WHOOP_REDIRECT_URI,
    });

    const response = await fetch(WHOOP_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[auth] Token exchange failed:", errorText);
      return res.redirect(
        `${process.env.FRONTEND_URL}?auth=error&reason=token_exchange`
      );
    }

    const data = await response.json();
    tokens.access_token = data.access_token;
    tokens.refresh_token = data.refresh_token;
    tokens.expires_at = Date.now() + data.expires_in * 1000;
    saveTokens();

    console.log("[auth] Whoop auth successful, tokens saved to disk.");
    res.redirect(`${process.env.FRONTEND_URL}?auth=success`);
  } catch (err) {
    console.error("[auth] OAuth callback error:", err);
    res.redirect(
      `${process.env.FRONTEND_URL}?auth=error&reason=exception`
    );
  }
});

// GET /auth/status — Check if authenticated
router.get("/status", (_req, res) => {
  res.json({ authenticated: !!tokens.access_token });
});

// GET /auth/logout — Clear tokens
router.get("/logout", (_req, res) => {
  tokens = { access_token: null, refresh_token: null, expires_at: null };
  saveTokens();
  res.json({ ok: true });
});

// Refresh token if expired
async function refreshIfNeeded() {
  if (!tokens.refresh_token) return null;
  if (tokens.expires_at && Date.now() < tokens.expires_at - 60_000) {
    return tokens.access_token;
  }

  console.log("[auth] Refreshing Whoop access token...");
  try {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: process.env.WHOOP_CLIENT_ID,
      client_secret: process.env.WHOOP_CLIENT_SECRET,
    });

    const response = await fetch(WHOOP_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!response.ok) {
      console.error("[auth] Token refresh failed:", await response.text());
      tokens = { access_token: null, refresh_token: null, expires_at: null };
      saveTokens();
      return null;
    }

    const data = await response.json();
    tokens.access_token = data.access_token;
    tokens.refresh_token = data.refresh_token;
    tokens.expires_at = Date.now() + data.expires_in * 1000;
    saveTokens();
    console.log("[auth] Token refreshed and saved.");
    return tokens.access_token;
  } catch (err) {
    console.error("[auth] Token refresh error:", err);
    return null;
  }
}

// Export tokens getter for whoop routes
router.getAccessToken = async () => {
  if (!tokens.access_token) return null;
  return refreshIfNeeded();
};

module.exports = router;
