from __future__ import annotations

import random
from pathlib import Path

import pandas as pd

SYNTHETIC_SKILLS = [
    "Python", "Java", "JavaScript", "TypeScript", "SQL", "React", "Node.js", "AWS",
    "Docker", "Pandas", "NumPy", "Machine Learning", "Data Analysis", "Git", "Linux",
    "PostgreSQL", "FastAPI", "Django", "Kubernetes", "Tableau", "Excel", "Figma",
]

ROOT = Path(__file__).resolve().parents[2]


def generate_development_dataset(rows: int = 1200, seed: int = 27) -> pd.DataFrame:
    """Generate explicitly synthetic development pairs, not real applicant data."""
    rng = random.Random(seed)
    examples = []
    for _ in range(rows):
        required = rng.sample(SYNTHETIC_SKILLS, rng.randint(2, 8))
        preferred = rng.sample([skill for skill in SYNTHETIC_SKILLS if skill not in required], rng.randint(0, 4))
        resume_skills = set(rng.sample(SYNTHETIC_SKILLS, rng.randint(0, len(SYNTHETIC_SKILLS))))
        coverage = len(resume_skills.intersection(required)) / len(required)
        preference_coverage = len(resume_skills.intersection(preferred)) / max(1, len(preferred))
        has_experience = rng.random() < 0.58
        has_projects = rng.random() < 0.62
        overlap_words = rng.uniform(0, 1)
        # Labels are synthetic formula outputs only; they are not human relevance judgments.
        score = 0.57 * coverage + 0.18 * preference_coverage + 0.14 * overlap_words
        score += 0.06 * has_experience + 0.05 * has_projects
        score = max(0.0, min(1.0, score + rng.gauss(0, 0.04)))
        examples.append({
            "resume_text": (
                f"Skills: {', '.join(sorted(resume_skills))}. "
                f"{'Experience: worked on delivery teams. ' if has_experience else ''}"
                f"{'Projects: built a portfolio solution. ' if has_projects else ''}"
            ),
            "job_text": f"Required: {', '.join(required)}. Preferred: {', '.join(preferred)}. "
            f"Role responsibilities include {', '.join(required[:3])}.",
            "required_skills": "|".join(required),
            "preferred_skills": "|".join(preferred),
            "synthetic_label": score,
            "data_origin": "synthetic_development_only",
        })
    return pd.DataFrame(examples)


def save_development_dataset(output_path: Path | None = None, rows: int = 1200, seed: int = 27) -> Path:
    destination = output_path or ROOT / "data" / "synthetic_matching_development.csv"
    destination.parent.mkdir(parents=True, exist_ok=True)
    generate_development_dataset(rows, seed).to_csv(destination, index=False)
    return destination
