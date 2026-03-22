const express = require("express");
const router = express.Router();
const authRouter = require("./auth");

const WHOOP_API = "https://api.prod.whoop.com/developer/v2";

// ──────────────────────────────────────────────
// Mock data — realistic Whoop values for UI dev
// ──────────────────────────────────────────────

function generateMockRecovery() {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const score = Math.round(40 + Math.random() * 55);
    days.push({
      cycle_id: 1000 + i,
      sleep_id: 2000 + i,
      created_at: d.toISOString(),
      updated_at: d.toISOString(),
      score: {
        user_calibrating: false,
        recovery_score: score,
        resting_heart_rate: Math.round(48 + Math.random() * 12),
        hrv_rmssd_milli: +(40 + Math.random() * 80).toFixed(1),
        spo2_percentage: +(95 + Math.random() * 4).toFixed(1),
        skin_temp_celsius: +(35.5 + Math.random() * 1.5).toFixed(1),
      },
    });
  }
  return { records: days, next_token: null };
}

function generateMockSleep() {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const totalMs = (6.5 + Math.random() * 2.5) * 3600000;
    const lightPct = 0.35 + Math.random() * 0.1;
    const remPct = 0.18 + Math.random() * 0.08;
    const swsPct = 0.15 + Math.random() * 0.08;
    const awakePct = 1 - lightPct - remPct - swsPct;

    days.push({
      id: 3000 + i,
      user_id: 1,
      created_at: d.toISOString(),
      updated_at: d.toISOString(),
      start: new Date(d.getTime() - totalMs - 1800000).toISOString(),
      end: d.toISOString(),
      timezone_offset: "-05:00",
      nap: false,
      score: {
        stage_summary: {
          total_in_bed_time_milli: Math.round(totalMs + 1200000),
          total_awake_time_milli: Math.round(totalMs * awakePct),
          total_no_data_time_milli: 0,
          total_light_sleep_time_milli: Math.round(totalMs * lightPct),
          total_slow_wave_sleep_time_milli: Math.round(totalMs * swsPct),
          total_rem_sleep_time_milli: Math.round(totalMs * remPct),
          sleep_cycle_count: Math.round(3 + Math.random() * 3),
          disturbance_count: Math.round(5 + Math.random() * 15),
        },
        sleep_needed: {
          baseline_milli: 7.5 * 3600000,
          need_from_sleep_debt_milli: Math.round(Math.random() * 1800000),
          need_from_recent_strain_milli: Math.round(Math.random() * 1200000),
          need_from_recent_nap_milli: 0,
        },
        respiratory_rate: +(14 + Math.random() * 3).toFixed(1),
        sleep_performance_percentage: +(70 + Math.random() * 28).toFixed(0),
        sleep_consistency_percentage: +(60 + Math.random() * 35).toFixed(0),
        sleep_efficiency_percentage: +(80 + Math.random() * 18).toFixed(0),
      },
    });
  }
  return { records: days, next_token: null };
}

function generateMockCycles() {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    days.push({
      id: 4000 + i,
      user_id: 1,
      created_at: d.toISOString(),
      updated_at: d.toISOString(),
      start: new Date(d.getTime() - 86400000).toISOString(),
      end: d.toISOString(),
      timezone_offset: "-05:00",
      score: {
        strain: +(5 + Math.random() * 14).toFixed(1),
        kilojoule: Math.round(6000 + Math.random() * 8000),
        average_heart_rate: Math.round(60 + Math.random() * 20),
        max_heart_rate: Math.round(140 + Math.random() * 50),
      },
    });
  }
  return { records: days, next_token: null };
}

function generateMockWorkouts() {
  const sportNames = [
    "Running", "Cycling", "Functional Fitness", "HIIT",
    "Weightlifting", "Yoga", "Swimming",
  ];
  const workouts = [];
  const now = new Date();
  const count = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < count; i++) {
    const durationMs = (20 + Math.random() * 70) * 60000;
    workouts.push({
      id: 5000 + i,
      user_id: 1,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      start: new Date(now.getTime() - durationMs - i * 3600000).toISOString(),
      end: new Date(now.getTime() - i * 3600000).toISOString(),
      timezone_offset: "-05:00",
      sport_id: 1 + Math.floor(Math.random() * 48),
      score: {
        strain: +(4 + Math.random() * 12).toFixed(1),
        average_heart_rate: Math.round(110 + Math.random() * 50),
        max_heart_rate: Math.round(150 + Math.random() * 40),
        kilojoule: Math.round(500 + Math.random() * 3000),
        percent_recorded: 1.0,
        distance_meter: Math.round(Math.random() * 10000),
        altitude_gain_meter: Math.round(Math.random() * 200),
        altitude_change_meter: Math.round(Math.random() * 50),
        zone_duration: {
          zone_zero_milli: Math.round(durationMs * 0.05),
          zone_one_milli: Math.round(durationMs * 0.15),
          zone_two_milli: Math.round(durationMs * 0.3),
          zone_three_milli: Math.round(durationMs * 0.25),
          zone_four_milli: Math.round(durationMs * 0.15),
          zone_five_milli: Math.round(durationMs * 0.1),
        },
      },
      sport_name: sportNames[Math.floor(Math.random() * sportNames.length)],
    });
  }
  return { records: workouts, next_token: null };
}

function generateMockBodyMeasurement() {
  return {
    height_meter: 1.78,
    weight_kilogram: 76.5,
    max_heart_rate: 192,
  };
}

const MOCK_MAP = {
  recovery: generateMockRecovery,
  sleep: generateMockSleep,
  cycle: generateMockCycles,
  workout: generateMockWorkouts,
  body_measurement: generateMockBodyMeasurement,
};

// ──────────────────────────
// Helpers
// ──────────────────────────

function last7DaysRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 7);
  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

// ──────────────────────────
// Proxy middleware
// ──────────────────────────

async function proxyToWhoop(endpoint, req, res, { addDateRange = false } = {}) {
  const accessToken = await authRouter.getAccessToken();

  if (!accessToken) {
    // Only return mock data when NOT authenticated
    const key = endpoint.replace(/^\//, "").split("?")[0];
    const mockFn = MOCK_MAP[key];
    if (mockFn) {
      return res.json({ ...mockFn(), _mock: true });
    }
    return res.status(401).json({ error: "Not authenticated" });
  }

  // Authenticated — call the real Whoop API, never fall back to mock
  try {
    const params = new URLSearchParams(req.query);

    // Add date range if the endpoint supports it and the caller didn't provide one
    if (addDateRange && !params.has("start")) {
      const range = last7DaysRange();
      params.set("start", range.start);
      params.set("end", range.end);
    }

    const qs = params.toString();
    const url = `${WHOOP_API}/${endpoint}${qs ? "?" + qs : ""}`;

    console.log(`[whoop] → ${url}`);

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const text = await response.text();

    if (!response.ok) {
      console.error(`[whoop] ✘ ${endpoint} ${response.status}:`, text);
      return res.status(response.status).json({
        error: `Whoop API responded ${response.status}`,
        detail: text,
      });
    }

    const data = JSON.parse(text);
    console.log(
      `[whoop] ✔ ${endpoint} — ${data.records?.length ?? "n/a"} records`
    );
    res.json(data);
  } catch (err) {
    console.error(`[whoop] ✘ proxy error (${endpoint}):`, err.message);
    res.status(500).json({ error: "Proxy request failed", detail: err.message });
  }
}

router.get("/recovery", (req, res) =>
  proxyToWhoop("recovery", req, res, { addDateRange: true })
);
router.get("/sleep", (req, res) =>
  proxyToWhoop("activity/sleep", req, res, { addDateRange: true })
);
router.get("/cycle", (req, res) =>
  proxyToWhoop("cycle", req, res, { addDateRange: true })
);
router.get("/workout", (req, res) =>
  proxyToWhoop("activity/workout", req, res, { addDateRange: true })
);
router.get("/body_measurement", (req, res) =>
  proxyToWhoop("user/body_measurement", req, res)
);

module.exports = router;
