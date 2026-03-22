"""
Analytics router — FastAPI endpoints for ACWR and Readiness algorithms.

Endpoints:
  GET /api/analytics/acwr        → ACWR analysis
  GET /api/analytics/readiness   → Composite readiness score
  GET /api/analytics/summary     → Combined dashboard payload

Query parameters:
  days (int): lookback window for data (default 28)

These endpoints consume the same WHOOP data shapes produced by the
existing Node.js whoopDataService and fatigue-log JSON.
"""

from __future__ import annotations

import json
import logging
from dataclasses import asdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from ..algorithms.acwr import calculate_acwr
from ..algorithms.readiness import calculate_readiness

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/analytics", tags=["analytics"])

# Path to the Node.js data directory (shared persistence layer)
DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
FATIGUE_LOG = DATA_DIR / "fatigue-log.json"


# ── Data loading helpers ─────────────────────────────────────────────

def _load_fatigue_logs() -> list[dict]:
    """Read the fatigue-log.json file written by the Node.js backend."""
    try:
        raw = FATIGUE_LOG.read_text(encoding="utf-8")
        logs = json.loads(raw)
        return logs if isinstance(logs, list) else []
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _filter_logs_by_days(logs: list[dict], days: int) -> list[dict]:
    cutoff = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")
    return [l for l in logs if l.get("date", "") >= cutoff]


def _mock_strain_history(days: int) -> list[float]:
    """Generate realistic mock strain data when WHOOP is not connected."""
    import random

    random.seed(42)  # deterministic mocks for consistency
    return [round(5 + random.random() * 14, 1) for _ in range(days)]


def _mock_recovery_history(days: int) -> dict[str, list[float]]:
    """Generate mock HRV, sleep, and RHR histories."""
    import random

    random.seed(42)
    hrv = [round(40 + random.random() * 80, 1) for _ in range(days)]
    sleep = [round(70 + random.random() * 28, 0) for _ in range(days)]
    rhr = [round(48 + random.random() * 12, 0) for _ in range(days)]
    return {"hrv": hrv, "sleep": sleep, "rhr": rhr}


# ── Endpoints ────────────────────────────────────────────────────────

@router.get("/acwr")
async def get_acwr(
    days: int = Query(default=28, ge=7, le=90, description="Lookback days"),
) -> dict[str, Any]:
    """Compute the Acute:Chronic Workload Ratio.

    Uses WHOOP strain history + local fatigue-log jump/sprint sessions.
    Falls back to mock data when strain data is unavailable.
    """
    try:
        logs = _load_fatigue_logs()
        recent_logs = _filter_logs_by_days(logs, days)

        # Sort oldest → newest by date
        recent_logs.sort(key=lambda l: l.get("date", ""))

        # TODO: pull real strain from WHOOP API when Python client is integrated
        strain_history = _mock_strain_history(days)
        is_mock = True

        result = calculate_acwr(strain_history, recent_logs)

        response = asdict(result)
        response["_mock"] = is_mock
        response["days"] = days
        response["sessions_analyzed"] = len(recent_logs)
        return response

    except Exception as exc:
        logger.exception("[analytics] ACWR error")
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/readiness")
async def get_readiness(
    days: int = Query(default=14, ge=3, le=90, description="Lookback days"),
) -> dict[str, Any]:
    """Compute composite training readiness.

    Combines HRV trends, sleep quality, RHR, and previous load.
    Falls back to mock data when WHOOP is not connected.
    """
    try:
        # TODO: pull real recovery/sleep data from WHOOP API
        mock = _mock_recovery_history(days)
        is_mock = True

        # Previous day load: approximate from yesterday's strain
        strain_history = _mock_strain_history(days)
        previous_load = strain_history[-1] * (100 / 21) if strain_history else 0

        # Add session load from fatigue logs for yesterday
        logs = _load_fatigue_logs()
        yesterday = (datetime.utcnow() - timedelta(days=1)).strftime("%Y-%m-%d")
        yesterday_logs = [l for l in logs if l.get("date") == yesterday]
        for log in yesterday_logs:
            jump_vol = log.get("jumpVolume", 0) or 0
            sprint_vol = log.get("sprintVolume", 0) or 0
            rpe = log.get("rpe", 5) or 5
            previous_load += (jump_vol * 1.5 + sprint_vol * 2.0) * (rpe / 10)

        result = calculate_readiness(
            hrv_history=mock["hrv"],
            sleep_history=mock["sleep"],
            rhr_history=mock["rhr"],
            previous_load=previous_load,
        )

        response = asdict(result)
        response["_mock"] = is_mock
        response["days"] = days
        return response

    except Exception as exc:
        logger.exception("[analytics] readiness error")
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/summary")
async def get_summary(
    days: int = Query(default=28, ge=7, le=90, description="Lookback days"),
) -> dict[str, Any]:
    """Combined analytics summary for the dashboard.

    Returns both ACWR and readiness in a single payload to reduce
    roundtrips from the frontend.
    """
    try:
        logs = _load_fatigue_logs()
        recent_logs = _filter_logs_by_days(logs, days)
        recent_logs.sort(key=lambda l: l.get("date", ""))

        # TODO: replace with real WHOOP data
        strain_history = _mock_strain_history(days)
        mock_recovery = _mock_recovery_history(days)
        is_mock = True

        # ACWR
        acwr_result = calculate_acwr(strain_history, recent_logs)

        # Readiness (use yesterday's last daily load from ACWR series)
        previous_load = strain_history[-1] * (100 / 21) if strain_history else 0
        yesterday = (datetime.utcnow() - timedelta(days=1)).strftime("%Y-%m-%d")
        for log in logs:
            if log.get("date") == yesterday:
                jump_vol = log.get("jumpVolume", 0) or 0
                sprint_vol = log.get("sprintVolume", 0) or 0
                rpe = log.get("rpe", 5) or 5
                previous_load += (jump_vol * 1.5 + sprint_vol * 2.0) * (rpe / 10)

        readiness_result = calculate_readiness(
            hrv_history=mock_recovery["hrv"],
            sleep_history=mock_recovery["sleep"],
            rhr_history=mock_recovery["rhr"],
            previous_load=previous_load,
        )

        return {
            "date": datetime.utcnow().strftime("%Y-%m-%d"),
            "acwr": asdict(acwr_result),
            "readiness": asdict(readiness_result),
            "sessions_analyzed": len(recent_logs),
            "days": days,
            "_mock": is_mock,
        }

    except Exception as exc:
        logger.exception("[analytics] summary error")
        raise HTTPException(status_code=500, detail=str(exc))
