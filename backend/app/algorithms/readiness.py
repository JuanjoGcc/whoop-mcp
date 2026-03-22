"""
Composite Readiness algorithm.

Combines HRV trends, sleep quality, resting heart rate deviations,
and previous training load into a single readiness score (0–100) with
category breakdowns and actionable recommendations.

This extends the logic in the existing Node.js services:
  - explosiveRecoveryService.js: HRV/RHR ratio scoring, phase multipliers
  - fatigueService.js: neuromuscular fatigue, cardiovascular fatigue
  - dualSession.js: afternoon readiness from morning session impact

The Python version adds:
  - Rolling coefficient of variation for HRV stability
  - Sleep debt accumulation across multiple nights
  - Composite weighted scoring with per-subsystem breakdowns
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import Enum


# ── Constants ────────────────────────────────────────────────────────

# Weight allocation for the composite score (must sum to 1.0)
W_HRV = 0.35
W_SLEEP = 0.25
W_RHR = 0.15
W_LOAD = 0.25

# HRV thresholds
HRV_CV_STABLE = 0.10      # coefficient of variation ≤ 10% = stable
HRV_CV_MODERATE = 0.20    # 10–20% = moderate variability
# > 20% = unstable

# Sleep thresholds (performance percentage from WHOOP)
SLEEP_PERF_GOOD = 85.0
SLEEP_PERF_OK = 70.0
SLEEP_DEBT_PENALTY_PER_HOUR = 5  # points deducted per hour of accumulated debt

# RHR deviation thresholds (fraction above baseline)
RHR_ELEVATED_MILD = 0.05   # 5% above baseline
RHR_ELEVATED_HIGH = 0.10   # 10% above baseline


class ReadinessLevel(str, Enum):
    OPTIMAL = "optimal"
    GOOD = "good"
    MODERATE = "moderate"
    LOW = "low"
    REST = "rest"


@dataclass(frozen=True)
class ReadinessResult:
    """Immutable composite readiness assessment."""
    score: int                    # 0–100 composite readiness
    level: ReadinessLevel
    hrv_score: int                # 0–100 HRV subscore
    sleep_score: int              # 0–100 sleep subscore
    rhr_score: int                # 0–100 RHR subscore
    load_score: int               # 0–100 previous-load subscore
    hrv_trend: str                # "rising", "stable", "declining"
    sleep_debt_hours: float       # accumulated sleep debt
    recommendation: str           # actionable guidance in Spanish
    training_cap: str             # max recommended session intensity


# ── Helpers ──────────────────────────────────────────────────────────

def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _std(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    m = _mean(values)
    return math.sqrt(sum((v - m) ** 2 for v in values) / (len(values) - 1))


def _coefficient_of_variation(values: list[float]) -> float:
    m = _mean(values)
    if m <= 0:
        return 0.0
    return _std(values) / m


def _trend(values: list[float]) -> str:
    """Simple linear-regression slope classification."""
    n = len(values)
    if n < 3:
        return "stable"
    # Slope via least-squares
    x_mean = (n - 1) / 2
    y_mean = _mean(values)
    num = sum((i - x_mean) * (v - y_mean) for i, v in enumerate(values))
    den = sum((i - x_mean) ** 2 for i in range(n))
    if den == 0:
        return "stable"
    slope = num / den
    # Normalize slope relative to mean
    relative_slope = slope / y_mean if y_mean > 0 else 0
    if relative_slope > 0.02:
        return "rising"
    if relative_slope < -0.02:
        return "declining"
    return "stable"


# ── Subscore calculators ─────────────────────────────────────────────

def _hrv_subscore(hrv_history: list[float]) -> tuple[int, str]:
    """Score HRV on 0-100 based on trend, stability, and latest value vs baseline."""
    if not hrv_history:
        return 50, "stable"

    baseline = _mean(hrv_history)
    latest = hrv_history[-1]
    cv = _coefficient_of_variation(hrv_history)
    hrv_trend = _trend(hrv_history)

    # Ratio of latest to baseline (mirroring explosiveRecoveryService.js formula)
    ratio = latest / baseline if baseline > 0 else 1.0
    ratio_score = _clamp(ratio * 50, 0, 65)  # max 65 from ratio alone

    # Stability bonus/penalty
    if cv <= HRV_CV_STABLE:
        stability_bonus = 20
    elif cv <= HRV_CV_MODERATE:
        stability_bonus = 10
    else:
        stability_bonus = -5

    # Trend bonus
    trend_bonus = {"rising": 15, "stable": 5, "declining": -10}[hrv_trend]

    score = round(_clamp(ratio_score + stability_bonus + trend_bonus, 0, 100))
    return score, hrv_trend


def _sleep_subscore(sleep_history: list[float]) -> tuple[int, float]:
    """Score sleep on 0-100 and compute accumulated sleep debt in hours.

    sleep_history: list of sleep_performance_percentage values (0-100),
    newest last.  Mirrors the WHOOP sleep score.sleep_performance_percentage.
    """
    if not sleep_history:
        return 50, 0.0

    latest = sleep_history[-1]
    avg_recent = _mean(sleep_history[-3:]) if len(sleep_history) >= 3 else latest

    # Sleep debt: each night below 100% = (100 - perf) / 100 * 8h baseline need
    # Accumulate over the history window (capped at 7 nights)
    window = sleep_history[-7:]
    debt_hours = sum(max(0, (100 - p) / 100) * 8.0 for p in window)
    # Cap debt contribution to 20 points penalty
    debt_penalty = min(debt_hours * SLEEP_DEBT_PENALTY_PER_HOUR / len(window), 25)

    # Base score from recent average
    if avg_recent >= SLEEP_PERF_GOOD:
        base = 85
    elif avg_recent >= SLEEP_PERF_OK:
        base = 65
    else:
        base = max(20, round(avg_recent * 0.7))

    # Trend bonus
    sleep_trend = _trend(sleep_history[-5:]) if len(sleep_history) >= 3 else "stable"
    trend_bonus = {"rising": 10, "stable": 0, "declining": -10}[sleep_trend]

    score = round(_clamp(base - debt_penalty + trend_bonus, 0, 100))
    avg_debt = round(debt_hours / len(window), 1) if window else 0.0
    return score, avg_debt


def _rhr_subscore(rhr_history: list[float]) -> int:
    """Score RHR on 0-100.  Lower RHR relative to baseline = better readiness.

    Mirrors the RHR deviation logic from fatigueService.calculateCardiovascularFatigue.
    """
    if not rhr_history:
        return 50

    baseline = _mean(rhr_history)
    latest = rhr_history[-1]

    if baseline <= 0:
        return 50

    deviation = (latest - baseline) / baseline

    if deviation <= 0:
        # RHR at or below baseline — excellent
        return round(_clamp(85 + abs(deviation) * 100, 85, 100))
    if deviation <= RHR_ELEVATED_MILD:
        return round(_clamp(70 - deviation * 200, 60, 75))
    if deviation <= RHR_ELEVATED_HIGH:
        return round(_clamp(50 - (deviation - RHR_ELEVATED_MILD) * 400, 30, 55))
    # Significantly elevated
    return round(_clamp(30 - (deviation - RHR_ELEVATED_HIGH) * 300, 0, 35))


def _load_subscore(previous_load: float) -> int:
    """Score previous load on 0-100.

    previous_load: a composite value representing yesterday's total load.
    Expected range is roughly 0-200 (strain*100/21 + session loads).
    Higher load = lower readiness subscore.
    """
    if previous_load <= 0:
        return 90  # no load yesterday = well rested

    # Sigmoid-style mapping: high load → low score
    # At load=50  → score ~75
    # At load=100 → score ~50
    # At load=150 → score ~25
    normalized = previous_load / 100  # center around 1.0
    score = 90 * math.exp(-0.7 * normalized)
    return round(_clamp(score, 5, 95))


# ── Recommendation engine ────────────────────────────────────────────

def _build_recommendation(
    level: ReadinessLevel,
    hrv_trend: str,
    sleep_debt_hours: float,
    score: int,
) -> tuple[str, str]:
    """Return (recommendation_text, training_cap)."""

    if level == ReadinessLevel.REST:
        rec = (
            "Tu cuerpo necesita recuperación. Evita carga hoy. "
            "Prioriza sueño y nutrición."
        )
        if sleep_debt_hours > 3:
            rec += f" Acumulas ~{sleep_debt_hours:.0f}h de deuda de sueño."
        return rec, "recovery_only"

    if level == ReadinessLevel.LOW:
        rec = (
            "Readiness bajo. Solo trabajo técnico liviano o movilidad activa. "
            "No agregues volumen de saltos."
        )
        if hrv_trend == "declining":
            rec += " Tu HRV viene en tendencia descendente — considera un día off."
        return rec, "technical_light"

    if level == ReadinessLevel.MODERATE:
        rec = (
            f"Readiness moderado ({score}/100). "
            "Puedes entrenar pero reduce el volumen 20-30%. "
            "Evita series máximas de saltos."
        )
        return rec, "moderate_volume"

    if level == ReadinessLevel.GOOD:
        rec = (
            f"Buena readiness ({score}/100). "
            "Sesión normal planificada. Puedes incluir trabajo explosivo."
        )
        if hrv_trend == "rising":
            rec += " Tu HRV está subiendo — buen momento para progresar."
        return rec, "normal"

    # OPTIMAL
    rec = (
        f"Readiness óptima ({score}/100). "
        "Día ideal para sesión exigente con volumen completo. "
        "Aprovecha la ventana."
    )
    return rec, "full_capacity"


# ── Public API ───────────────────────────────────────────────────────

def calculate_readiness(
    hrv_history: list[float],
    sleep_history: list[float],
    rhr_history: list[float],
    previous_load: float,
) -> ReadinessResult:
    """Calculate composite training readiness.

    Parameters
    ----------
    hrv_history : list[float]
        HRV RMSSD values in milliseconds, ordered oldest → newest.
        Ideally 7–30 days.  Maps to WHOOP recovery.score.hrv_rmssd_milli.
    sleep_history : list[float]
        Sleep performance percentages (0–100), oldest → newest.
        Maps to WHOOP sleep.score.sleep_performance_percentage.
    rhr_history : list[float]
        Resting heart rate values in bpm, oldest → newest.
        Maps to WHOOP recovery.score.resting_heart_rate.
    previous_load : float
        Composite load from the previous day.  Use the daily_load value
        from the ACWR module or sum strain + session loads.

    Returns
    -------
    ReadinessResult
    """
    hrv_score, hrv_trend = _hrv_subscore(hrv_history)
    sleep_score, sleep_debt = _sleep_subscore(sleep_history)
    rhr_score = _rhr_subscore(rhr_history)
    load_score = _load_subscore(previous_load)

    composite = round(
        hrv_score * W_HRV
        + sleep_score * W_SLEEP
        + rhr_score * W_RHR
        + load_score * W_LOAD
    )
    composite = int(_clamp(composite, 0, 100))

    if composite >= 80:
        level = ReadinessLevel.OPTIMAL
    elif composite >= 65:
        level = ReadinessLevel.GOOD
    elif composite >= 45:
        level = ReadinessLevel.MODERATE
    elif composite >= 25:
        level = ReadinessLevel.LOW
    else:
        level = ReadinessLevel.REST

    recommendation, training_cap = _build_recommendation(
        level, hrv_trend, sleep_debt, composite
    )

    return ReadinessResult(
        score=composite,
        level=level,
        hrv_score=hrv_score,
        sleep_score=sleep_score,
        rhr_score=rhr_score,
        load_score=load_score,
        hrv_trend=hrv_trend,
        sleep_debt_hours=sleep_debt,
        recommendation=recommendation,
        training_cap=training_cap,
    )
