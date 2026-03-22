const express = require("express");
const { v4: uuidv4 } = require("uuid");
const fatigueService = require("../services/fatigueService");
const whoopData = require("../services/whoopDataService");

const router = express.Router();

// POST /api/fatigue-log
router.post("/fatigue-log", async (req, res) => {
  try {
    const { session, sessionType, rpe, jumpVolume, sprintVolume, notes } =
      req.body;

    // Validation
    if (!["morning", "afternoon"].includes(session))
      return res.status(400).json({ error: 'session must be "morning" or "afternoon"' });
    if (
      !["power", "speed", "technical", "conditioning", "recovery"].includes(
        sessionType
      )
    )
      return res.status(400).json({ error: "Invalid sessionType" });
    if (!Number.isInteger(rpe) || rpe < 1 || rpe > 10)
      return res.status(400).json({ error: "rpe must be 1-10" });

    const entry = {
      id: uuidv4(),
      date: new Date().toISOString().slice(0, 10),
      session,
      sessionType,
      rpe,
      jumpVolume: jumpVolume || 0,
      sprintVolume: sprintVolume || 0,
      notes: notes || "",
    };

    const saved = await fatigueService.addLog(entry);
    res.json(saved);
  } catch (err) {
    console.error("[fatigue] POST error:", err.message);
    res.status(500).json({ error: "Failed to save fatigue log" });
  }
});

// GET /api/fatigue-log
router.get("/fatigue-log", async (_req, res) => {
  try {
    const logs = await fatigueService.getLogsForDays(7);
    res.json(logs);
  } catch (err) {
    console.error("[fatigue] GET logs error:", err.message);
    res.status(500).json({ error: "Failed to read fatigue logs" });
  }
});

// PATCH /api/fatigue-log/:id
router.patch("/fatigue-log/:id", async (req, res) => {
  try {
    const { sessionType, rpe, jumpVolume, sprintVolume, notes } = req.body;
    const updates = {};
    if (sessionType) updates.sessionType = sessionType;
    if (Number.isInteger(rpe) && rpe >= 1 && rpe <= 10) updates.rpe = rpe;
    if (jumpVolume !== undefined) updates.jumpVolume = parseInt(jumpVolume) || 0;
    if (sprintVolume !== undefined) updates.sprintVolume = parseInt(sprintVolume) || 0;
    if (notes !== undefined) updates.notes = notes;

    const updated = await fatigueService.updateLog(req.params.id, updates);
    if (!updated) return res.status(404).json({ error: "Log not found" });
    res.json(updated);
  } catch (err) {
    console.error("[fatigue] PATCH error:", err.message);
    res.status(500).json({ error: "Failed to update fatigue log" });
  }
});

// DELETE /api/fatigue-log/:id
router.delete("/fatigue-log/:id", async (req, res) => {
  try {
    const deleted = await fatigueService.deleteLog(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Log not found" });
    res.json({ ok: true });
  } catch (err) {
    console.error("[fatigue] DELETE error:", err.message);
    res.status(500).json({ error: "Failed to delete fatigue log" });
  }
});

// GET /api/fatigue-analysis?date=YYYY-MM-DD
router.get("/fatigue-analysis", async (req, res) => {
  try {
    const authenticated = await whoopData.isAuthenticated();
    if (!authenticated) {
      // NM fatigue uses only local session logs, so we can compute it even without Whoop
      const { neuromuscularFatigue, cnsLoadLast3Days } =
        await fatigueService.calculateNeuromuscularFatigue();
      // CV fatigue needs Whoop — estimate from recent RPE logs
      const recentLogs = await fatigueService.getLogsForDays(2);
      const rpeAvg =
        recentLogs.length > 0
          ? recentLogs.reduce((sum, l) => sum + (l.rpe || 0), 0) / recentLogs.length
          : 0;
      const cardiovascularFatigue = Math.min(100, Math.round(rpeAvg * 10));

      const recommendation = fatigueService.getRecommendation(
        cardiovascularFatigue,
        neuromuscularFatigue
      );

      return res.json({
        date: req.query.date || new Date().toISOString().slice(0, 10),
        cardiovascularFatigue,
        neuromuscularFatigue,
        cnsLoadLast3Days,
        recommendation,
        _mock: true,
      });
    }
    const analysis = await fatigueService.analyze(req.query.date);
    res.json(analysis);
  } catch (err) {
    console.error("[fatigue] Analysis error:", err.message);
    res.status(500).json({ error: "Failed to compute fatigue analysis" });
  }
});

module.exports = router;
