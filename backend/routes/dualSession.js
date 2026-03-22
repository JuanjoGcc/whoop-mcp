const express = require("express");
const whoopData = require("../services/whoopDataService");
const fatigueService = require("../services/fatigueService");
const explosiveService = require("../services/explosiveRecoveryService");

const router = express.Router();

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function buildMockResponse() {
  return {
    _mock: true,
    date: new Date().toISOString().slice(0, 10),
    morningSession: {
      logged: true,
      source: "manual",
      whoopWorkoutId: null,
      type: "power",
      rpe: 7,
      strain: null,
      zoneHighMinutes: 0,
      completedAt: "09:30",
      sport_name: null,
    },
    afternoonReadiness: {
      score: 62,
      recommendation: "Fatiga matutina moderada. Ajusta el volumen esta tarde.",
      optimalStartTime: "16:00",
      estimatedHoursToRecover: 6.5,
      warningFlags: ["RPE matutino moderado-alto (7/10)"],
    },
    projectedNightHRV: {
      estimateMilli: 42.5,
      vsBaseline: "-2.1ms",
      confidence: "medium",
      explanation:
        "Carga total del día moderada. HRV proyectado cercano a tu baseline.",
    },
    tomorrowOutlook: {
      projectedRecovery: 65,
      trafficLight: "yellow",
      recommendation:
        "Recovery moderado esperado mañana. Planifica sesión técnica o de baja intensidad.",
    },
  };
}

// GET /api/dual-session/today
router.get("/today", async (_req, res) => {
  try {
    const authenticated = await whoopData.isAuthenticated();

    if (!authenticated) {
      return res.json(buildMockResponse());
    }

    const today = new Date().toISOString().slice(0, 10);

    // Fetch all needed data in parallel
    const [todayWorkouts, cycleRecords, baselines, explosiveAnalysis] =
      await Promise.all([
        whoopData.getWorkoutRecords(1),
        whoopData.getCycleRecords(1),
        whoopData.get30DayBaselines(),
        explosiveService.analyze("development"),
      ]);

    // Fatigue logs for today
    const todayLogs = await fatigueService.getLogsForDays(1);
    const morningLog = todayLogs.find((l) => l.session === "morning");

    // Detect morning workout from Whoop (first workout today before 13:00)
    const morningWorkout = (todayWorkouts || []).find((w) => {
      const endHour = new Date(w.end).getHours();
      return endHour < 13;
    });

    // Build morning session data
    let morningSession;
    if (morningWorkout) {
      const zones = morningWorkout.score?.zone_duration || morningWorkout.score?.zone_durations || {};
      const highZoneMs = (zones.zone_four_milli || 0) + (zones.zone_five_milli || 0);

      morningSession = {
        logged: true,
        source: "whoop",
        whoopWorkoutId: morningWorkout.id,
        type: morningLog?.sessionType || "conditioning",
        rpe: morningLog?.rpe || 5,
        strain: morningWorkout.score?.strain || 0,
        zoneHighMinutes: Math.round(highZoneMs / 60000),
        completedAt: new Date(morningWorkout.end).toLocaleTimeString("en", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
        sport_name: morningWorkout.sport_name || null,
      };
    } else if (morningLog) {
      morningSession = {
        logged: true,
        source: "manual",
        whoopWorkoutId: null,
        type: morningLog.sessionType,
        rpe: morningLog.rpe,
        strain: null,
        zoneHighMinutes: 0,
        completedAt: null,
        sport_name: null,
      };
    } else {
      morningSession = {
        logged: false,
        source: null,
        whoopWorkoutId: null,
        type: null,
        rpe: null,
        strain: null,
        zoneHighMinutes: 0,
        completedAt: null,
        sport_name: null,
      };
    }

    // Afternoon readiness
    const expRecovery = explosiveAnalysis.explosiveRecovery || 60;
    const rpe = morningSession.rpe || 0;
    const sessionType = morningSession.type || "conditioning";
    const zoneHighMin = morningSession.zoneHighMinutes || 0;

    const rpePenalty = rpe >= 8 ? 15 : rpe >= 5 ? 8 : 3;
    const typePenalty = ["power", "speed"].includes(sessionType) ? 10 : 0;
    const zonePenalty =
      zoneHighMin > 20 ? 8 : zoneHighMin > 10 ? 4 : 0;

    const afternoonScore = clamp(
      expRecovery - rpePenalty - typePenalty - zonePenalty,
      0,
      100
    );

    // Optimal start time
    const hoursRecover =
      4 + rpe * 0.5 + (["power", "speed"].includes(sessionType) ? 2 : 0);
    let optimalStart = "16:00";
    if (morningSession.completedAt) {
      const [h, m] = morningSession.completedAt.split(":").map(Number);
      const startMinutes = h * 60 + m + hoursRecover * 60;
      const oH = Math.floor(startMinutes / 60);
      const oM = Math.round(startMinutes % 60);
      optimalStart = `${String(oH).padStart(2, "0")}:${String(oM).padStart(2, "0")}`;
    }

    const warningFlags = [];
    if (rpe >= 8) warningFlags.push(`RPE matutino alto (${rpe}/10) — considera reducir series esta tarde`);
    else if (rpe >= 6) warningFlags.push(`RPE matutino moderado-alto (${rpe}/10)`);
    if (zoneHighMin > 20) warningFlags.push(`${zoneHighMin} minutos en zonas 4-5 esta mañana`);
    if (["power", "speed"].includes(sessionType))
      warningFlags.push("Sesión matutina de alta demanda neuromuscular");

    let recommendation;
    if (afternoonScore >= 70) recommendation = "Buena readiness para la tarde. Sesión normal planificada.";
    else if (afternoonScore >= 50) recommendation = "Fatiga matutina moderada. Ajusta el volumen esta tarde.";
    else recommendation = "Fatiga matutina alta. Considera sesión técnica liviana o recuperación activa.";

    // Projected night HRV
    const latestCycle = (cycleRecords || [])[0];
    const totalDayStrain = latestCycle?.score?.strain || 0;
    const { hrvBaseline } = baselines;

    let factor;
    if (totalDayStrain > 16) factor = 0.8;
    else if (totalDayStrain < 10) factor = 1.03;
    else factor = 1 - (totalDayStrain / 21) * 0.25;

    const estimatedHRV = +(hrvBaseline * factor).toFixed(1);
    const vsBaseline = +(estimatedHRV - hrvBaseline).toFixed(1);

    const confidence =
      totalDayStrain > 14 ? "high" : totalDayStrain > 8 ? "medium" : "low";

    let hrvExplanation;
    if (vsBaseline >= 2) hrvExplanation = "Día de baja carga. HRV proyectado por encima de tu baseline.";
    else if (vsBaseline >= -2) hrvExplanation = "Carga moderada. HRV proyectado cercano a tu baseline.";
    else hrvExplanation = "Carga total del día alta. HRV proyectado bajo tu baseline.";

    // Tomorrow outlook
    const projectedRecovery = clamp(
      Math.round(
        50 + (vsBaseline / hrvBaseline) * 100 + (100 - afternoonScore) * -0.15
      ),
      0,
      100
    );

    let trafficLight;
    if (projectedRecovery >= 70) trafficLight = "green";
    else if (projectedRecovery >= 50) trafficLight = "yellow";
    else trafficLight = "red";

    const tomorrowRec =
      trafficLight === "green"
        ? "Recovery alto esperado mañana. Aprovecha para sesión exigente."
        : trafficLight === "yellow"
          ? "Recovery moderado esperado mañana. Planifica sesión técnica o de baja intensidad."
          : "Recovery bajo esperado mañana. Prioriza la recuperación.";

    res.json({
      date: today,
      morningSession,
      afternoonReadiness: {
        score: afternoonScore,
        recommendation,
        optimalStartTime: optimalStart,
        estimatedHoursToRecover: +hoursRecover.toFixed(1),
        warningFlags,
      },
      projectedNightHRV: {
        estimateMilli: estimatedHRV,
        vsBaseline: `${vsBaseline >= 0 ? "+" : ""}${vsBaseline}ms`,
        confidence,
        explanation: hrvExplanation,
      },
      tomorrowOutlook: {
        projectedRecovery,
        trafficLight,
        recommendation: tomorrowRec,
      },
    });
  } catch (err) {
    console.error("[dual-session] error:", err.message);
    res.status(500).json({ error: "Failed to compute dual session analysis" });
  }
});

module.exports = router;
