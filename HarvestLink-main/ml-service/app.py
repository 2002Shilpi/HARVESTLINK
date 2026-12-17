"""
HarvestLink Python ML Forecasting Microservice (FastAPI).

Reads official AGMARKNET records (`is_sample = FALSE`) from PostgreSQL
or evaluates/forecasts explicit observation payloads passed by the Node API.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
import psycopg

from forecaster import DEFAULT_HORIZON_STEPS, forecast_crop_series


def _load_dotenv_into_env() -> None:
    """Load root .env values cleanly without overriding existing env vars."""
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


_load_dotenv_into_env()

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
ML_CACHE: Dict[str, Dict[str, Any]] = {}

app = FastAPI(
    title="HarvestLink ML Forecasting Service",
    version="1.0.0",
    description="Seasonal Ridge, Random Forest & Hybrid Ensemble agricultural price forecasting on AGMARKNET records.",
)


class SeriesObservationInput(BaseModel):
    date: str
    modalPrice: float = Field(..., ge=0)
    arrivalTonnes: Optional[float] = Field(default=None, ge=0)


class ForecastSeriesRequest(BaseModel):
    crop: str = Field(..., min_length=1)
    horizon: int = Field(default=DEFAULT_HORIZON_STEPS, ge=1, le=12)
    observations: List[SeriesObservationInput]


def _fetch_official_crop_series(crop: str, market_id: Optional[int] = None) -> Dict[str, Any]:
    if not DATABASE_URL:
        raise HTTPException(status_code=503, detail="DATABASE_URL is not configured for ML service.")
    sql = """
        SELECT
            mp.recorded_on::text AS date,
            AVG(mp.modal_price)::float AS "modalPrice",
            SUM(COALESCE(mp.arrival_tonnes, 0))::float AS "arrivalTonnes",
            COUNT(*)::int AS row_count
        FROM mandi_prices mp
        WHERE LOWER(mp.crop) = LOWER(%s)
          AND mp.is_sample = FALSE
          AND (%s::bigint IS NULL OR mp.market_id = %s)
        GROUP BY mp.recorded_on
        ORDER BY mp.recorded_on ASC
    """
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute(sql, (crop, market_id, market_id))
            rows = cur.fetchall()
    observations = [
        {
            "date": r[0][:10],
            "modalPrice": float(r[1]),
            "arrivalTonnes": float(r[2]) if r[2] and r[2] > 0 else None,
        }
        for r in rows
    ]
    total_raw_rows = sum(int(r[3]) for r in rows)
    return {"observations": observations, "totalRawRows": total_raw_rows}


@app.get("/health")
def health() -> Dict[str, Any]:
    db_ok = False
    official_records = 0
    if DATABASE_URL:
        try:
            with psycopg.connect(DATABASE_URL, connect_timeout=3) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*)::int FROM mandi_prices WHERE is_sample = FALSE")
                    row = cur.fetchone()
                    official_records = int(row[0]) if row else 0
                    db_ok = True
        except Exception:
            db_ok = False
    return {
        "status": "ok",
        "service": "harvestlink-ml-forecaster",
        "engine": "python-scikit-learn",
        "db": db_ok,
        "officialRecords": official_records,
    }


@app.post("/forecast/series")
def forecast_from_series(payload: ForecastSeriesRequest) -> Dict[str, Any]:
    raw_rows = [item.model_dump() for item in payload.observations]
    return forecast_crop_series(raw_rows, payload.crop.strip(), horizon_steps=payload.horizon)


@app.get("/forecast")
def forecast_crop(
    crop: str = Query(..., min_length=1),
    marketId: Optional[int] = Query(default=None, ge=1),
    horizon: int = Query(default=DEFAULT_HORIZON_STEPS, ge=1, le=12),
) -> Dict[str, Any]:
    crop_clean = crop.strip()
    fetched = _fetch_official_crop_series(crop_clean, marketId)
    obs = fetched["observations"]
    latest = obs[-1]["date"] if obs else "none"
    cache_key = f"{crop_clean.lower()}::{marketId or 'all'}::{horizon}::{len(obs)}::{latest}"
    if cache_key in ML_CACHE:
        return ML_CACHE[cache_key]

    result = forecast_crop_series(obs, crop_clean, horizon_steps=horizon)
    result["source"] = "Official PostgreSQL AGMARKNET records (is_sample = FALSE)"
    result["marketId"] = marketId
    result["rawRecordCount"] = fetched["totalRawRows"]
    ML_CACHE[cache_key] = result
    return result


@app.get("/evaluate")
def evaluate_crop(
    crop: str = Query(..., min_length=1),
    marketId: Optional[int] = Query(default=None, ge=1),
) -> Dict[str, Any]:
    return forecast_crop(crop=crop, marketId=marketId, horizon=DEFAULT_HORIZON_STEPS)
