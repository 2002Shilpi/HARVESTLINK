from datetime import date, timedelta
import math
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402
from forecaster import MIN_OBSERVATIONS_REQUIRED, forecast_crop_series  # noqa: E402
from app import app  # noqa: E402


def generate_seasonal_series(num_points: int = 40) -> list[dict]:
    start = date(2025, 1, 1)
    rows = []
    for i in range(num_points):
        d = start + timedelta(days=i * 10)
        seasonal = 8.0 * math.sin(2.0 * math.pi * d.timetuple().tm_yday / 365.25)
        trend = 0.05 * i
        price = 30.0 + seasonal + trend
        rows.append({"date": d.isoformat(), "modalPrice": round(price, 2), "arrivalTonnes": 120 + (i % 5) * 20})
    return rows


class ForecasterTests(unittest.TestCase):
    def test_rejects_insufficient_history_cleanly(self):
        short_rows = generate_seasonal_series(MIN_OBSERVATIONS_REQUIRED - 2)
        res = forecast_crop_series(short_rows, "Onion")
        self.assertFalse(res["available"])
        self.assertEqual(res["observationCount"], MIN_OBSERVATIONS_REQUIRED - 2)
        self.assertIn("distinct official dates are required", res["reason"])

    def test_learns_seasonal_series_and_outputs_non_negative_trajectory(self):
        rows = generate_seasonal_series(45)
        res = forecast_crop_series(rows, "Onion", horizon_steps=4)
        self.assertTrue(res["available"])
        self.assertEqual(res["engine"], "python-scikit-learn")
        self.assertIn(res["selectedModel"], ("seasonalRidge", "randomForest", "hybridEnsemble"))
        self.assertEqual(len(res["trajectory"]), 4)
        for point in res["trajectory"]:
            self.assertGreaterEqual(point["estimate"], 0.0)
            self.assertGreaterEqual(point["lower"], 0.0)
            self.assertGreaterEqual(point["upper"], point["estimate"])
            self.assertLessEqual(point["lower"], point["estimate"])

        metrics = res["evaluation"]["metricsByModel"]
        self.assertIn("meanBaseline", metrics)
        self.assertIn("linearTrend", metrics)
        self.assertIn("seasonalRidge", metrics)
        self.assertIn("randomForest", metrics)
        self.assertIn("hybridEnsemble", metrics)
        # Seasonal ML must outperform naive constant baseline on seasonal curve
        best_ml_rmse = metrics[res["selectedModel"]]["rmse"]
        self.assertLess(best_ml_rmse, metrics["meanBaseline"]["rmse"])

    def test_fastapi_series_endpoint_returns_valid_forecast(self):
        client = TestClient(app)
        payload = {"crop": "Tomato", "horizon": 3, "observations": generate_seasonal_series(30)}
        response = client.post("/forecast/series", json=payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["available"])
        self.assertEqual(len(body["trajectory"]), 3)


if __name__ == "__main__":
    unittest.main()
