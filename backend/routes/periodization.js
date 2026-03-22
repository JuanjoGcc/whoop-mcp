const express = require("express");
const fs = require("fs").promises;
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const whoopData = require("../services/whoopDataService");

const router = express.Router();
const DATA_FILE = path.join(__dirname, "..", "data", "periodization.json");

const phaseName = {
  load: "Carga",
  development: "Desarrollo",
  taper: "Puesta a Punto",
  competition: "Competencia",
  recovery: "Recuperación",
};

const phaseMultiplier = {
  load: 1.15,
  development: 1.0,
  taper: 0.85,
  competition: 0.9,
  recovery: 1.2,
};

const recoveryExpectations = {
  load: "Recovery bajo es normal en semana de carga. Prioriza el sueño.",
  development: "Semana de desarrollo. Busca recovery estable entre 60–80%.",
  taper: "Tu HRV debería estar subiendo. Si sigue bajo, reduce más el volumen.",
  competition: "Conserva energía. Evita strain innecesario hoy.",
  recovery: "Semana de recuperación. Deja que el cuerpo absorba la carga.",
};

const strainGuidelines = {
  load: "Semana de carga. Strain hasta 18 es aceptable si el sueño es bueno.",
  development: "Mantén strain entre 10–16. Balance entre carga y adaptación.",
  taper: "Mantén strain diario entre 8–12. Evita superar 14.",
  competition: "Strain mínimo. Solo calentamiento y competencia.",
  recovery: "Strain bajo 10. Movimiento activo sin carga real.",
};

async function readData() {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return { cycles: [] };
  }
}

async function writeData(data) {
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2));
}

function getCurrentPhase(data) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const cycle of data.cycles) {
    for (const week of cycle.weeks) {
      const weekStart = new Date(week.weekStart);
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 7);

      if (today >= weekStart && today < weekEnd) {
        return { cycle, week };
      }
    }
  }
  return null;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function findNextCompetition(cycle, fromWeekStart) {
  const from = new Date(fromWeekStart);
  for (const w of cycle.weeks) {
    const ws = new Date(w.weekStart);
    if (ws >= from && w.phase === "competition" && w.targetCompetition) {
      const diff = Math.ceil((ws - from) / 86400000);
      return { name: w.targetCompetition, daysUntil: diff };
    }
  }
  return null;
}

// GET /api/periodization/current
router.get("/current", async (_req, res) => {
  try {
    const data = await readData();
    const found = getCurrentPhase(data);

    if (!found) {
      return res.json({
        phase: null,
        phaseName: "Sin ciclo configurado",
        cycleId: null,
        cycleName: null,
        daysUntilCompetition: null,
        nextCompetition: null,
        recoveryExpectation: null,
        strainGuideline: null,
        contextualRecovery: null,
      });
    }

    const { cycle, week } = found;
    const competition = findNextCompetition(cycle, week.weekStart);

    // Contextual recovery: get Whoop recovery and apply phase multiplier
    let contextualRecovery = null;
    const authenticated = await whoopData.isAuthenticated();

    if (authenticated) {
      const todayRecovery = await whoopData.getTodayRecovery();
      if (todayRecovery?.score?.recovery_score != null) {
        const mult = phaseMultiplier[week.phase] || 1.0;
        contextualRecovery = clamp(
          Math.round(todayRecovery.score.recovery_score * mult),
          0,
          100
        );
      }
    }

    res.json({
      phase: week.phase,
      phaseName: phaseName[week.phase] || week.phase,
      cycleId: cycle.id,
      cycleName: cycle.name,
      daysUntilCompetition: competition?.daysUntil ?? null,
      nextCompetition: competition?.name ?? null,
      recoveryExpectation: recoveryExpectations[week.phase] || null,
      strainGuideline: strainGuidelines[week.phase] || null,
      contextualRecovery,
    });
  } catch (err) {
    console.error("[periodization] current error:", err.message);
    res.status(500).json({ error: "Failed to get current phase" });
  }
});

// GET /api/periodization/cycles
router.get("/cycles", async (_req, res) => {
  try {
    const data = await readData();
    res.json(data.cycles);
  } catch (err) {
    console.error("[periodization] list error:", err.message);
    res.status(500).json({ error: "Failed to list cycles" });
  }
});

// POST /api/periodization/cycles
router.post("/cycles", async (req, res) => {
  try {
    const { name, startDate, endDate, weeks } = req.body;

    if (!name || !startDate || !endDate)
      return res.status(400).json({ error: "name, startDate, endDate required" });

    const cycle = {
      id: uuidv4(),
      name,
      startDate,
      endDate,
      weeks: weeks || [],
    };

    const data = await readData();
    data.cycles.push(cycle);
    await writeData(data);
    res.json(cycle);
  } catch (err) {
    console.error("[periodization] create error:", err.message);
    res.status(500).json({ error: "Failed to create cycle" });
  }
});

// PATCH /api/periodization/week
router.patch("/week", async (req, res) => {
  try {
    const { cycleId, weekStart, phase, targetCompetition } = req.body;

    if (!cycleId || !weekStart || !phase)
      return res.status(400).json({ error: "cycleId, weekStart, phase required" });

    const data = await readData();
    const cycle = data.cycles.find((c) => c.id === cycleId);
    if (!cycle) return res.status(404).json({ error: "Cycle not found" });

    const week = cycle.weeks.find((w) => w.weekStart === weekStart);
    if (week) {
      week.phase = phase;
      week.targetCompetition = targetCompetition ?? week.targetCompetition;
    } else {
      cycle.weeks.push({ weekStart, phase, targetCompetition: targetCompetition || null });
      cycle.weeks.sort((a, b) => new Date(a.weekStart) - new Date(b.weekStart));
    }

    await writeData(data);
    res.json(cycle);
  } catch (err) {
    console.error("[periodization] patch error:", err.message);
    res.status(500).json({ error: "Failed to update week" });
  }
});

module.exports = router;
