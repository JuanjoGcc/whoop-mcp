const fs = require("fs").promises;
const path = require("path");
const whoopData = require("./whoopDataService");

const LOG_FILE = path.join(__dirname, "..", "data", "fatigue-log.json");

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

async function readLogs() {
  try {
    const raw = await fs.readFile(LOG_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function writeLogs(logs) {
  await fs.writeFile(LOG_FILE, JSON.stringify(logs, null, 2));
}

async function addLog(entry) {
  const logs = await readLogs();
  logs.push(entry);
  await writeLogs(logs);
  return entry;
}

/**
 * Get fatigue logs for the last N days.
 */
async function getLogsForDays(days) {
  const logs = await readLogs();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  cutoff.setHours(0, 0, 0, 0);

  return logs.filter((l) => new Date(l.date) >= cutoff);
}

/**
 * Calculate cardiovascular fatigue (0-100).
 */
async function calculateCardiovascularFatigue(todayRecovery, baselines) {
  if (!todayRecovery || !todayRecovery.score) return 50; // default

  const { recovery_score, hrv_rmssd_milli, resting_heart_rate } =
    todayRecovery.score;
  const { hrvBaseline, rhrBaseline } = baselines;

  // HRV deviation: positive means HRV is below baseline
  const hrvDeviation =
    hrvBaseline > 0 ? (hrvBaseline - hrv_rmssd_milli) / hrvBaseline : 0;

  // RHR deviation: positive means RHR is elevated
  const rhrDeviation =
    rhrBaseline > 0 ? (resting_heart_rate - rhrBaseline) / rhrBaseline : 0;

  // Average RPE from the last 48 hours of logs
  const recentLogs = await getLogsForDays(2);
  const rpeAvg =
    recentLogs.length > 0
      ? recentLogs.reduce((sum, l) => sum + (l.rpe || 0), 0) / recentLogs.length
      : 5;

  const raw =
    (1 - recovery_score / 100) * 40 +
    hrvDeviation * 35 +
    rhrDeviation * 15 +
    (rpeAvg / 10) * 10;

  return clamp(Math.round(raw * 100), 0, 100);
}

/**
 * Calculate neuromuscular fatigue (0-100).
 */
async function calculateNeuromuscularFatigue() {
  const typeMultiplier = {
    power: 1.5,
    speed: 1.3,
    technical: 1.0,
    conditioning: 0.8,
    recovery: 0.3,
  };

  const decayFactor = [1.0, 0.7, 0.4]; // today, yesterday, day before

  const logs = await getLogsForDays(3);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let cnsLoad = 0;

  for (const log of logs) {
    const logDate = new Date(log.date);
    logDate.setHours(0, 0, 0, 0);

    const daysDiff = Math.round((today - logDate) / 86400000);
    const decay = decayFactor[Math.min(daysDiff, 2)] ?? 0.4;
    const mult = typeMultiplier[log.sessionType] ?? 1.0;

    const contribution =
      ((log.jumpVolume || 0) * 1.5 + (log.sprintVolume || 0) * 2.0) * mult;

    cnsLoad += contribution * decay;
  }

  return {
    neuromuscularFatigue: clamp(Math.round((cnsLoad / 300) * 100), 0, 100),
    cnsLoadLast3Days: Math.round(cnsLoad),
  };
}

/**
 * Get recommendation text based on the fatigue levels.
 */
function getRecommendation(cardio, neuro) {
  if (cardio >= 70 && neuro >= 70)
    return "Recuperación completa necesaria. Evita saltos y sprints hoy.";
  if (cardio < 50 && neuro >= 70)
    return "OK cardiovascular pero CNS comprometido. Solo trabajo técnico liviano.";
  if (cardio >= 70 && neuro < 50)
    return "Fatiga aeróbica presente. Potencia corta y descansada puede funcionar.";
  if (cardio < 50 && neuro < 50)
    return "Sistema listo. Día ideal para sesión exigente.";
  return "Fatiga moderada. Escucha el cuerpo y ajusta el volumen.";
}

/**
 * Full fatigue analysis for a given date.
 */
async function analyze(dateStr) {
  const authenticated = await whoopData.isAuthenticated();

  let todayRecovery = null;
  let baselines = { hrvBaseline: 50, rhrBaseline: 60 };

  if (authenticated) {
    [todayRecovery, baselines] = await Promise.all([
      whoopData.getTodayRecovery(),
      whoopData.get30DayBaselines(),
    ]);
  }

  const cardiovascularFatigue = await calculateCardiovascularFatigue(
    todayRecovery,
    baselines
  );

  const { neuromuscularFatigue, cnsLoadLast3Days } =
    await calculateNeuromuscularFatigue();

  const recommendation = getRecommendation(
    cardiovascularFatigue,
    neuromuscularFatigue
  );

  return {
    date: dateStr || new Date().toISOString().slice(0, 10),
    cardiovascularFatigue,
    neuromuscularFatigue,
    cnsLoadLast3Days,
    recommendation,
  };
}

// ── Mock data ──
function mockAnalysis(dateStr) {
  return {
    date: dateStr || new Date().toISOString().slice(0, 10),
    cardiovascularFatigue: 42,
    neuromuscularFatigue: 65,
    cnsLoadLast3Days: 195,
    recommendation:
      "OK cardiovascular pero CNS comprometido. Solo trabajo técnico liviano.",
  };
}

async function updateLog(id, updates) {
  const logs = await readLogs();
  const idx = logs.findIndex((l) => l.id === id);
  if (idx === -1) return null;
  logs[idx] = { ...logs[idx], ...updates, id: logs[idx].id, date: logs[idx].date };
  await writeLogs(logs);
  return logs[idx];
}

async function deleteLog(id) {
  const logs = await readLogs();
  const idx = logs.findIndex((l) => l.id === id);
  if (idx === -1) return false;
  logs.splice(idx, 1);
  await writeLogs(logs);
  return true;
}

module.exports = {
  readLogs,
  addLog,
  updateLog,
  deleteLog,
  getLogsForDays,
  analyze,
  mockAnalysis,
  calculateCardiovascularFatigue,
  calculateNeuromuscularFatigue,
  getRecommendation,
};
