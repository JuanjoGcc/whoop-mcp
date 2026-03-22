require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const authRoutes = require("./routes/auth");
const whoopRoutes = require("./routes/whoop");
const fatigueRoutes = require("./routes/fatigue");
const periodizationRoutes = require("./routes/periodization");
const dualSessionRoutes = require("./routes/dualSession");
const explosiveService = require("./services/explosiveRecoveryService");
const whoopData = require("./services/whoopDataService");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  })
);
app.use(express.json());

app.use("/auth", authRoutes);
app.use("/api/whoop", whoopRoutes);
app.use("/api", fatigueRoutes);
app.use("/api/periodization", periodizationRoutes);
app.use("/api/dual-session", dualSessionRoutes);

// GET /api/recovery/explosive
app.get("/api/recovery/explosive", async (_req, res) => {
  try {
    const authenticated = await whoopData.isAuthenticated();
    if (!authenticated) {
      return res.json({ ...explosiveService.mockAnalysis(), _mock: true });
    }
    let currentPhase = "development";
    try {
      const pData = JSON.parse(
        fs.readFileSync(path.join(__dirname, "data", "periodization.json"), "utf-8")
      );
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      outer: for (const cycle of pData.cycles) {
        for (const week of cycle.weeks) {
          const ws = new Date(week.weekStart);
          ws.setHours(0, 0, 0, 0);
          const we = new Date(ws);
          we.setDate(we.getDate() + 7);
          if (today >= ws && today < we) {
            currentPhase = week.phase;
            break outer;
          }
        }
      }
    } catch {}
    const analysis = await explosiveService.analyze(currentPhase);
    res.json(analysis);
  } catch (err) {
    console.error("[explosive] error:", err.message);
    res.status(500).json({ error: "Failed to compute explosive recovery" });
  }
});

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
