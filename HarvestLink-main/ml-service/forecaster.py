"""
HarvestLink ML Agricultural Price Forecasting Engine.

Uses chronological lag, rolling statistics, exponential moving averages,
Fourier seasonality terms, and scikit-learn regressors (Ridge, Random Forest,
and a Hybrid Ensemble) evaluated via strict out-of-sample chronological holdout.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

MIN_OBSERVATIONS_REQUIRED = 12
DEFAULT_HORIZON_STEPS = 4


@dataclass
class Observation:
    obs_date: date
    modal_price: float
    arrival_tonnes: Optional[float] = None


def parse_observations(raw_rows: Sequence[Dict[str, Any]]) -> List[Observation]:
    """Normalize, deduplicate by calendar date (daily mean), and sort chronologically."""
    by_date: Dict[date, Dict[str, Any]] = {}
    for row in raw_rows:
        raw_date = row.get("date") or row.get("recorded_on")
        if raw_date is None:
            continue
        if isinstance(raw_date, datetime):
            parsed_date = raw_date.date()
        elif isinstance(raw_date, date):
            parsed_date = raw_date
        else:
            parsed_date = date.fromisoformat(str(raw_date)[:10])

        price_val = row.get("modalPrice") if "modalPrice" in row else row.get("modal_price")
        if price_val is None:
            price_val = row.get("price")
        try:
            price = float(price_val)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(price) or price < 0:
            continue

        arr_val = row.get("arrivalTonnes") if "arrivalTonnes" in row else row.get("arrival_tonnes")
        arrival: Optional[float] = None
        if arr_val is not None:
            try:
                parsed_arr = float(arr_val)
                if math.isfinite(parsed_arr) and parsed_arr >= 0:
                    arrival = parsed_arr
            except (TypeError, ValueError):
                arrival = None

        bucket = by_date.setdefault(parsed_date, {"prices": [], "arrivals": []})
        bucket["prices"].append(price)
        if arrival is not None:
            bucket["arrivals"].append(arrival)

    sorted_dates = sorted(by_date.keys())
    observations: List[Observation] = []
    for d in sorted_dates:
        bucket = by_date[d]
        avg_price = float(sum(bucket["prices"]) / len(bucket["prices"]))
        total_arrival = float(sum(bucket["arrivals"])) if bucket["arrivals"] else None
        observations.append(Observation(obs_date=d, modal_price=avg_price, arrival_tonnes=total_arrival))
    return observations


def _seasonal_features(obs_date: date) -> List[float]:
    doy = obs_date.timetuple().tm_yday
    angle1 = 2.0 * math.pi * doy / 365.25
    angle2 = 4.0 * math.pi * doy / 365.25
    month_angle = 2.0 * math.pi * obs_date.month / 12.0
    return [
        math.sin(angle1),
        math.cos(angle1),
        math.sin(angle2),
        math.cos(angle2),
        math.sin(month_angle),
        math.cos(month_angle),
    ]


def _build_feature_vector(
    history_prices: Sequence[float],
    target_date: date,
    arrival_log: float,
) -> List[float]:
    """Compute causal features using only prices strictly before target_date."""
    n = len(history_prices)
    lag1 = history_prices[-1]
    lag2 = history_prices[-2] if n >= 2 else lag1
    lag3 = history_prices[-3] if n >= 3 else lag2

    win3 = history_prices[-3:]
    win6 = history_prices[-6:]
    roll_mean3 = float(sum(win3) / len(win3))
    roll_mean6 = float(sum(win6) / len(win6))
    roll_std6 = float(np.std(win6)) if len(win6) >= 2 else 0.0

    # Causal EWMA
    ewm = float(history_prices[0])
    for p in history_prices[1:]:
        ewm = 0.35 * p + 0.65 * ewm

    momentum = lag1 - lag2
    seasonal = _seasonal_features(target_date)
    return [
        lag1,
        lag2,
        lag3,
        roll_mean3,
        roll_mean6,
        roll_std6,
        ewm,
        momentum,
        arrival_log,
        *seasonal,
    ]


FEATURE_NAMES = [
    "lag_1_price",
    "lag_2_price",
    "lag_3_price",
    "rolling_mean_3",
    "rolling_mean_6",
    "rolling_std_6",
    "ewma_level",
    "short_momentum",
    "log_arrival_tonnes",
    "doy_sin_1",
    "doy_cos_1",
    "doy_sin_2",
    "doy_cos_2",
    "month_sin",
    "month_cos",
]


def _prepare_supervised_matrix(observations: Sequence[Observation], min_history: int = 3) -> Tuple[np.ndarray, np.ndarray, List[date]]:
    prices = [o.modal_price for o in observations]
    known_arrivals = [math.log1p(o.arrival_tonnes) for o in observations if o.arrival_tonnes is not None]
    median_arrival_log = float(np.median(known_arrivals)) if known_arrivals else 0.0

    x_rows: List[List[float]] = []
    y_vals: List[float] = []
    target_dates: List[date] = []

    for idx in range(min_history, len(observations)):
        obs = observations[idx]
        prior_arrival = observations[idx - 1].arrival_tonnes
        arr_log = math.log1p(prior_arrival) if prior_arrival is not None else median_arrival_log
        vec = _build_feature_vector(prices[:idx], obs.obs_date, arr_log)
        x_rows.append(vec)
        y_vals.append(obs.modal_price)
        target_dates.append(obs.obs_date)

    return np.asarray(x_rows, dtype=float), np.asarray(y_vals, dtype=float), target_dates


def compute_metrics(actual: Sequence[float], predicted: Sequence[float]) -> Dict[str, float]:
    y_true = np.asarray(actual, dtype=float)
    y_pred = np.maximum(0.0, np.asarray(predicted, dtype=float))
    errors = y_true - y_pred
    mae = float(np.mean(np.abs(errors)))
    rmse = float(np.sqrt(np.mean(errors ** 2)))
    denom = (np.abs(y_true) + np.abs(y_pred)) / 2.0
    smape_terms = np.where(denom > 1e-9, np.abs(errors) / denom * 100.0, 0.0)
    smape = float(np.mean(smape_terms))
    return {
        "mae": round(mae, 2),
        "rmse": round(rmse, 2),
        "smapePercent": round(smape, 2),
    }


def _fit_models(x_train: np.ndarray, y_train: np.ndarray) -> Tuple[Pipeline, RandomForestRegressor]:
    ridge = Pipeline([
        ("scaler", StandardScaler()),
        ("model", Ridge(alpha=5.0, random_state=42)),
    ])
    ridge.fit(x_train, y_train)

    rf = RandomForestRegressor(
        n_estimators=140,
        max_depth=6,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=1,
    )
    rf.fit(x_train, y_train)
    return ridge, rf


def _estimate_median_cadence_days(observations: Sequence[Observation]) -> int:
    if len(observations) < 2:
        return 7
    gaps = [
        (observations[i].obs_date - observations[i - 1].obs_date).days
        for i in range(1, len(observations))
        if (observations[i].obs_date - observations[i - 1].obs_date).days > 0
    ]
    if not gaps:
        return 7
    return max(1, min(30, int(round(float(np.median(gaps))))))


def forecast_crop_series(
    raw_rows: Sequence[Dict[str, Any]],
    crop_name: str,
    horizon_steps: int = DEFAULT_HORIZON_STEPS,
) -> Dict[str, Any]:
    """
    Evaluate candidate ML models chronologically and produce a multi-step forecast.
    Strictly returns available=False when observations < MIN_OBSERVATIONS_REQUIRED.
    """
    observations = parse_observations(raw_rows)
    if len(observations) < MIN_OBSERVATIONS_REQUIRED:
        return {
            "crop": crop_name,
            "available": False,
            "engine": "scikit-learn",
            "observationCount": len(observations),
            "requiredObservations": MIN_OBSERVATIONS_REQUIRED,
            "reason": f"At least {MIN_OBSERVATIONS_REQUIRED} distinct official dates are required for ML seasonal forecasting (found {len(observations)}).",
        }

    horizon = max(1, min(12, int(horizon_steps)))
    x_all, y_all, target_dates = _prepare_supervised_matrix(observations, min_history=3)

    # 80/20 chronological split aligned with Express evaluation split on raw observations when possible
    split_row_idx = max(6, min(len(x_all) - 2, int(math.floor(len(x_all) * 0.8))))
    x_train, y_train = x_all[:split_row_idx], y_all[:split_row_idx]
    x_test, y_test = x_all[split_row_idx:], y_all[split_row_idx:]

    # Naive & linear trend baselines evaluated over the exact same y_test dates for apples-to-apples comparison
    mean_baseline_val = float(np.mean(y_train))
    mean_preds = np.full_like(y_test, mean_baseline_val)

    train_indices = np.arange(len(y_train), dtype=float)
    test_indices = np.arange(len(y_train), len(y_train) + len(y_test), dtype=float)
    slope, intercept = np.polyfit(train_indices, y_train, 1)
    linear_preds = np.maximum(0.0, slope * test_indices + intercept)

    # ML models trained strictly on y_train (< split_row_idx)
    ridge_eval, rf_eval = _fit_models(x_train, y_train)
    ridge_preds = np.maximum(0.0, ridge_eval.predict(x_test))
    rf_preds = np.maximum(0.0, rf_eval.predict(x_test))
    ensemble_preds = 0.5 * ridge_preds + 0.5 * rf_preds

    model_metrics = {
        "meanBaseline": compute_metrics(y_test, mean_preds),
        "linearTrend": compute_metrics(y_test, linear_preds),
        "seasonalRidge": compute_metrics(y_test, ridge_preds),
        "randomForest": compute_metrics(y_test, rf_preds),
        "hybridEnsemble": compute_metrics(y_test, ensemble_preds),
    }

    ml_candidates = ["seasonalRidge", "randomForest", "hybridEnsemble"]
    best_model_key = min(ml_candidates, key=lambda key: (model_metrics[key]["rmse"], model_metrics[key]["mae"]))
    best_rmse = model_metrics[best_model_key]["rmse"]
    residual_sigma = max(0.5, float(best_rmse))

    # Refit on full supervised dataset for forward trajectory
    ridge_full, rf_full = _fit_models(x_all, y_all)

    def predict_one(feature_vec: List[float]) -> float:
        arr = np.asarray([feature_vec], dtype=float)
        p_ridge = max(0.0, float(ridge_full.predict(arr)[0]))
        p_rf = max(0.0, float(rf_full.predict(arr)[0]))
        if best_model_key == "seasonalRidge":
            return p_ridge
        if best_model_key == "randomForest":
            return p_rf
        return 0.5 * p_ridge + 0.5 * p_rf

    known_arrivals = [math.log1p(o.arrival_tonnes) for o in observations if o.arrival_tonnes is not None]
    last_arrival_log = math.log1p(observations[-1].arrival_tonnes) if observations[-1].arrival_tonnes is not None else (
        float(np.median(known_arrivals)) if known_arrivals else 0.0
    )

    cadence_days = _estimate_median_cadence_days(observations)
    rolling_prices = [o.modal_price for o in observations]
    last_date = observations[-1].obs_date

    trajectory: List[Dict[str, Any]] = []
    for step in range(1, horizon + 1):
        target_d = last_date + timedelta(days=cadence_days * step)
        feat = _build_feature_vector(rolling_prices, target_d, last_arrival_log)
        point_est = predict_one(feat)
        # Widen empirical band gently with horizon sqrt(step)
        band = 1.28 * residual_sigma * math.sqrt(step)
        trajectory.append({
            "step": step,
            "targetDate": target_d.isoformat(),
            "estimate": round(point_est, 2),
            "lower": round(max(0.0, point_est - band), 2),
            "upper": round(point_est + band, 2),
        })
        rolling_prices.append(point_est)

    # Top feature drivers from Random Forest
    importances = rf_full.feature_importances_
    top_drivers = [
        {"feature": FEATURE_NAMES[i], "importance": round(float(importances[i]), 3)}
        for i in np.argsort(importances)[::-1][:4]
    ]

    model_labels = {
        "seasonalRidge": "Seasonal Ridge Regression (Lag + Fourier Calendar)",
        "randomForest": "Random Forest Regressor (Non-linear Lag + Seasonality)",
        "hybridEnsemble": "Hybrid Seasonal Ensemble (50% Ridge + 50% Random Forest)",
    }

    return {
        "crop": crop_name,
        "available": True,
        "engine": "python-scikit-learn",
        "selectedModel": best_model_key,
        "selectedModelLabel": model_labels[best_model_key],
        "cadenceDays": cadence_days,
        "observationCount": len(observations),
        "historicalPeriod": {
            "startDate": observations[0].obs_date.isoformat(),
            "endDate": observations[-1].obs_date.isoformat(),
        },
        "nextStep": trajectory[0],
        "trajectory": trajectory,
        "topDrivers": top_drivers,
        "evaluation": {
            "split": {
                "trainStart": target_dates[0].isoformat(),
                "trainEnd": target_dates[split_row_idx - 1].isoformat(),
                "testStart": target_dates[split_row_idx].isoformat(),
                "testEnd": target_dates[-1].isoformat(),
                "trainSamples": int(len(y_train)),
                "testSamples": int(len(y_test)),
            },
            "testActualMean": round(float(np.mean(y_test)), 2),
            "metricsByModel": model_metrics,
        },
        "warning": (
            "Chronological out-of-sample evaluation & residual-based uncertainty bands; "
            "market prices remain subject to supply shocks, weather, and arrival surges."
        ),
    }
