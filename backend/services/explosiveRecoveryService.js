const whoopData = require("./whoopDataService");
const fatigueService = require("./fatigueService");

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

const phaseMultiplier = {
  load: 1.1,
  development: 1.0,
  taper: 0.9,
  competition: 0.95,
  recovery: 1.15,
};

function calculateExplosiveRecovery(inputs) {
  const {
    whoopRecovery,
    hrv,
    hrvBaseline30d,
    rhr,
    rhrBaseline30d,
    sleepPerformance,
    neuromuscularFatigue,
    currentPhase,
  } = inputs;

  const hrvScore = hrvBaseline30d > 0 ? (hrv / hrvBaseline30d) * 50 : 25;
  const rhrScore = rhr > 0 ? (rhrBaseline30d / rhr) * 20 : 10;
  const sleepScore = (sleepPerformance || 0) * 0.2;
  const nmPenalty = (neuromuscularFatigue || 0) * 0.15;

  const rawScore = hrvScore + rhrScore + sleepScore - nmPenalty;
  const mult = phaseMultiplier[currentPhase] || 1.0;

  return clamp(Math.round(rawScore * mult), 0, 100);
}

function getReadiness(explosiveRecovery, nmFatigue, cvFatigue) {
  let readinessForJumps, readinessForSprints, readinessForTechnical;

  if (explosiveRecovery < 35 || nmFatigue >= 80) {
    readinessForJumps = "rest";
  } else if (explosiveRecovery >= 75 && nmFatigue < 50) {
    readinessForJumps = "high";
  } else if (explosiveRecovery >= 55) {
    readinessForJumps = "moderate";
  } else {
    readinessForJumps = "low";
  }

  // Sprints: 5pts lower thresholds
  if (explosiveRecovery < 30 || nmFatigue >= 80) {
    readinessForSprints = "rest";
  } else if (explosiveRecovery >= 70 && nmFatigue < 50) {
    readinessForSprints = "high";
  } else if (explosiveRecovery >= 50) {
    readinessForSprints = "moderate";
  } else {
    readinessForSprints = "low";
  }

  // Technical: based on cardio fatigue, more permissive
  if (cvFatigue < 40) {
    readinessForTechnical = "high";
  } else if (cvFatigue < 65) {
    readinessForTechnical = "moderate";
  } else {
    readinessForTechnical = "low";
  }

  return { readinessForJumps, readinessForSprints, readinessForTechnical };
}

function getDeltaExplanation(delta, nmFatigue) {
  if (delta <= -10) {
    return "Tu fatiga neuromuscular acumulada reduce tu readiness para trabajo explosivo aunque el HRV esté OK.";
  }
  if (delta <= -5) {
    return "Hay algo de fatiga residual afectando tu rendimiento explosivo.";
  }
  if (delta >= 5) {
    return "Tu perfil neuromuscular está mejor que tu recovery Whoop general. Aprovecha para trabajo explosivo.";
  }
  return "Tu recovery explosivo está alineado con tu recovery Whoop.";
}

function getExplosiveRecommendation(readiness) {
  const { readinessForJumps, readinessForSprints, readinessForTechnical } =
    readiness;

  if (readinessForJumps === "rest" && readinessForSprints === "rest")
    return "Día de recuperación. Evita trabajo explosivo y sprints.";
  if (readinessForJumps === "high" && readinessForSprints === "high")
    return "Excelente día para trabajo explosivo máximo. Aprovecha la ventana.";
  if (readinessForTechnical === "high")
    return "Buen día para trabajo técnico. Evita sesiones de saltos máximos y sprints full.";
  return "Día para trabajo moderado. Ajusta el volumen según sensaciones.";
}

/**
 * Full explosive recovery analysis.
 */
async function analyze(currentPhase) {
  const authenticated = await whoopData.isAuthenticated();

  if (!authenticated) return mockAnalysis();

  const [todayRecovery, baselines, sleepRecords, fatigueAnalysis] =
    await Promise.all([
      whoopData.getTodayRecovery(),
      whoopData.get30DayBaselines(),
      whoopData.getSleepRecords(2),
      fatigueService.analyze(),
    ]);

  if (!todayRecovery || !todayRecovery.score) return mockAnalysis();

  const whoopRecovery = todayRecovery.score.recovery_score || 0;
  const hrv = todayRecovery.score.hrv_rmssd_milli || 0;
  const rhr = todayRecovery.score.resting_heart_rate || 0;

  // Latest non-nap sleep performance
  const latestSleep = (sleepRecords || []).find(
    (s) => !s.nap && s.score_state === "SCORED"
  );
  const sleepPerformance = latestSleep?.score?.sleep_performance_percentage || 0;

  const explosiveRecovery = calculateExplosiveRecovery({
    whoopRecovery,
    hrv,
    hrvBaseline30d: baselines.hrvBaseline,
    rhr,
    rhrBaseline30d: baselines.rhrBaseline,
    sleepPerformance: Number(sleepPerformance),
    neuromuscularFatigue: fatigueAnalysis.neuromuscularFatigue,
    currentPhase: currentPhase || "development",
  });

  const delta = explosiveRecovery - whoopRecovery;

  const readiness = getReadiness(
    explosiveRecovery,
    fatigueAnalysis.neuromuscularFatigue,
    fatigueAnalysis.cardiovascularFatigue
  );

  return {
    whoopRecovery,
    explosiveRecovery,
    delta,
    deltaExplanation: getDeltaExplanation(
      delta,
      fatigueAnalysis.neuromuscularFatigue
    ),
    ...readiness,
    recommendation: getExplosiveRecommendation(readiness),
  };
}

function mockAnalysis() {
  return {
    whoopRecovery: 72,
    explosiveRecovery: 61,
    delta: -11,
    deltaExplanation:
      "Tu fatiga neuromuscular acumulada reduce tu readiness para trabajo explosivo aunque el HRV esté OK.",
    readinessForJumps: "moderate",
    readinessForSprints: "low",
    readinessForTechnical: "high",
    recommendation:
      "Buen día para trabajo técnico. Evita sesiones de saltos máximos y sprints full.",
  };
}

module.exports = { analyze, calculateExplosiveRecovery, getReadiness, mockAnalysis };
