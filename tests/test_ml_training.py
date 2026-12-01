from pathlib import Path

from ml.data.synthetic import save_development_dataset
from ml.training import train_model


def test_training_handles_empty_preferred_skills_and_writes_synthetic_report(
    tmp_path: Path,
    monkeypatch,
):
    dataset_path = save_development_dataset(tmp_path / "pairs.csv", rows=120, seed=3)
    monkeypatch.setattr(train_model, "MODEL_PATH", tmp_path / "model.joblib")
    monkeypatch.setattr(train_model, "REPORT_PATH", tmp_path / "report.json")

    report = train_model.train(dataset_path, seed=3)

    assert report["dataOrigin"] == "synthetic_development_only"
    assert report["trainingRows"] + report["testRows"] == 120
    assert train_model.MODEL_PATH.exists()
    assert train_model.REPORT_PATH.exists()
