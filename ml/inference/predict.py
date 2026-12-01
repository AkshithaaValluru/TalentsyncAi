from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib

from ml.features import build_feature_vector
from ml.training.train_model import MODEL_PATH


@lru_cache(maxsize=1)
def load_model() -> dict[str, Any] | None:
    if not MODEL_PATH.exists():
        return None
    return joblib.load(MODEL_PATH)


def model_status() -> dict[str, Any]:
    bundle = load_model()
    if not bundle:
        return {
            "available": False,
            "engine": "TF-IDF baseline",
            "message": "No trained model artifact exists. The app uses the baseline local NLP similarity engine.",
        }
    return {
        "available": True,
        "engine": "synthetic development relevance regressor",
        "dataOrigin": bundle["metadata"]["dataOrigin"],
        "message": "Trained on synthetic development pairs only; estimates are not validated on real resumes or hiring outcomes.",
        "metrics": bundle["metadata"]["metrics"],
    }


def predict_relevance(
    resume_text: str,
    job_text: str,
    required_skills: list[str] | None = None,
    preferred_skills: list[str] | None = None,
) -> float | None:
    bundle = load_model()
    if not bundle:
        return None
    features = build_feature_vector(resume_text, job_text, required_skills, preferred_skills)
    prediction = float(bundle["model"].predict(features)[0])
    return max(0.0, min(100.0, round(prediction * 100, 1)))


def clear_model_cache() -> None:
    load_model.cache_clear()
