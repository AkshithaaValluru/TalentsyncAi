from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import train_test_split

from ml.data.synthetic import save_development_dataset
from ml.features import FEATURE_NAMES, build_feature_vector

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "ml" / "models" / "synthetic_relevance_model.joblib"
REPORT_PATH = ROOT / "ml" / "evaluation" / "synthetic_model_report.json"


def train(dataset_path: Path | None = None, seed: int = 27) -> dict[str, object]:
    dataset = dataset_path or save_development_dataset(seed=seed)
    frame = pd.read_csv(dataset).fillna("")
    required_columns = {"resume_text", "job_text", "required_skills", "preferred_skills", "synthetic_label", "data_origin"}
    missing_columns = required_columns - set(frame.columns)
    if missing_columns:
        raise ValueError(f"Dataset is missing columns: {', '.join(sorted(missing_columns))}")
    if set(frame["data_origin"].dropna()) != {"synthetic_development_only"}:
        raise ValueError("This training script only accepts the documented synthetic development dataset.")
    if len(frame) < 30:
        raise ValueError("At least 30 rows are needed for a reproducible train/test split.")

    matrix = []
    for row in frame.itertuples(index=False):
        required = row.required_skills.split("|") if row.required_skills else []
        preferred = row.preferred_skills.split("|") if row.preferred_skills else []
        matrix.append(build_feature_vector(row.resume_text, row.job_text, required, preferred)[0])
    features = np.asarray(matrix)
    labels = frame["synthetic_label"].to_numpy(dtype=float)
    train_x, test_x, train_y, test_y = train_test_split(
        features, labels, test_size=0.2, random_state=seed,
    )
    model = HistGradientBoostingRegressor(
        max_iter=100,
        learning_rate=0.07,
        max_leaf_nodes=15,
        l2_regularization=1.0,
        random_state=seed,
    )
    model.fit(train_x, train_y)
    predictions = np.clip(model.predict(test_x), 0, 1)
    report: dict[str, object] = {
        "dataset": str(dataset.relative_to(ROOT) if dataset.is_relative_to(ROOT) else dataset),
        "dataOrigin": "synthetic_development_only",
        "trainingRows": len(train_x),
        "testRows": len(test_x),
        "seed": seed,
        "features": list(FEATURE_NAMES),
        "metrics": {
            "mae": float(mean_absolute_error(test_y, predictions)),
            "rmse": float(np.sqrt(mean_squared_error(test_y, predictions))),
            "r2": float(r2_score(test_y, predictions)),
        },
        "limitations": [
            "Synthetic labels are generated from a toy formula, not human-judged job relevance.",
            "Metrics only measure recovery of that synthetic formula and do not show real-world hiring validity.",
            "Do not interpret the output as probability of interview, employment, or candidate quality.",
        ],
        "trainedAt": datetime.now(timezone.utc).isoformat(),
    }

    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, "features": FEATURE_NAMES, "metadata": report}, MODEL_PATH)
    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the synthetic-only local relevance demonstration model.")
    parser.add_argument("--dataset", type=Path, default=None)
    parser.add_argument("--seed", type=int, default=27)
    args = parser.parse_args()
    report = train(args.dataset, args.seed)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
