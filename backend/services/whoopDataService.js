const authRouter = require("../routes/auth");

const WHOOP_API = "https://api.prod.whoop.com/developer/v2";

/**
 * Fetch data from the Whoop API with automatic pagination.
 * Returns an array of records.
 */
async function fetchWhoop(endpoint, params = {}) {
  const token = await authRouter.getAccessToken();
  if (!token) return null;

  const allRecords = [];
  let nextToken = null;

  do {
    const qs = new URLSearchParams({ ...params, limit: "25" });
    if (nextToken) qs.set("nextToken", nextToken);

    const url = `${WHOOP_API}/${endpoint}?${qs}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      console.error(`[whoopData] ${endpoint} ${res.status}: ${await res.text()}`);
      return null;
    }

    const data = await res.json();

    if (data.records) {
      allRecords.push(...data.records);
    } else {
      // Single-object endpoints (e.g. body measurement)
      return data;
    }

    nextToken = data.next_token || null;
  } while (nextToken);

  return allRecords;
}

/**
 * Fetch a single-object endpoint (no records array)
 */
async function fetchWhoopSingle(endpoint) {
  const token = await authRouter.getAccessToken();
  if (!token) return null;

  const url = `${WHOOP_API}/${endpoint}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    console.error(`[whoopData] ${endpoint} ${res.status}: ${await res.text()}`);
    return null;
  }

  return res.json();
}

/**
 * Get recovery records for the last N days.
 */
async function getRecoveryRecords(days = 30) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);

  return fetchWhoop("recovery", {
    start: start.toISOString(),
    end: end.toISOString(),
  });
}

/**
 * Get today's recovery (latest record).
 */
async function getTodayRecovery() {
  const records = await getRecoveryRecords(2);
  if (!records || records.length === 0) return null;
  // Sort descending by sleep start → first is latest
  return records[0];
}

/**
 * Get sleep records for the last N days.
 */
async function getSleepRecords(days = 7) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);

  return fetchWhoop("activity/sleep", {
    start: start.toISOString(),
    end: end.toISOString(),
  });
}

/**
 * Get workout records for the last N days (or today).
 */
async function getWorkoutRecords(days = 1) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  // For "today" we set start to midnight
  if (days <= 1) {
    start.setHours(0, 0, 0, 0);
  }

  return fetchWhoop("activity/workout", {
    start: start.toISOString(),
    end: end.toISOString(),
  });
}

/**
 * Get cycle records for the last N days.
 */
async function getCycleRecords(days = 7) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days);

  return fetchWhoop("cycle", {
    start: start.toISOString(),
    end: end.toISOString(),
  });
}

/**
 * Compute 30-day HRV and RHR baselines.
 */
async function get30DayBaselines() {
  const records = await getRecoveryRecords(30);
  if (!records || records.length === 0) {
    return { hrvBaseline: 50, rhrBaseline: 60 }; // safe defaults
  }

  const scored = records.filter(
    (r) => r.score_state === "SCORED" && r.score
  );
  if (scored.length === 0) {
    return { hrvBaseline: 50, rhrBaseline: 60 };
  }

  const hrvSum = scored.reduce(
    (acc, r) => acc + (r.score.hrv_rmssd_milli || 0),
    0
  );
  const rhrSum = scored.reduce(
    (acc, r) => acc + (r.score.resting_heart_rate || 0),
    0
  );

  return {
    hrvBaseline: hrvSum / scored.length,
    rhrBaseline: rhrSum / scored.length,
  };
}

function isAuthenticated() {
  return authRouter.getAccessToken().then((t) => !!t);
}

module.exports = {
  fetchWhoop,
  fetchWhoopSingle,
  getRecoveryRecords,
  getTodayRecovery,
  getSleepRecords,
  getWorkoutRecords,
  getCycleRecords,
  get30DayBaselines,
  isAuthenticated,
};
