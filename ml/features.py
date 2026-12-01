from __future__ import annotations

import re
from typing import Any

import numpy as np
import spacy
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

SKILL_TERMS = {
    "Python", "Java", "JavaScript", "TypeScript", "C", "C++", "C#", "Go", "Rust", "Kotlin",
    "Swift", "PHP", "Ruby", "SQL", "HTML", "CSS", "React", "Angular", "Vue", "Next.js",
    "Node.js", "Express", "FastAPI", "Django", "Flask", "Spring Boot", "REST API", "GraphQL",
    "Git", "Docker", "Kubernetes", "AWS", "Azure", "GCP", "Linux", "PostgreSQL", "MySQL",
    "SQLite", "MongoDB", "Redis", "Pandas", "NumPy", "Scikit-learn", "TensorFlow", "PyTorch",
    "Machine Learning", "Deep Learning", "NLP", "Data Analysis", "Data Visualization",
    "Power BI", "Tableau", "Excel", "Figma", "Agile", "Scrum", "Project Management",
}
SKILL_LOOKUP = {term.casefold(): term for term in SKILL_TERMS}
try:
    NLP = spacy.load("en_core_web_sm")
except OSError:
    NLP = spacy.blank("en")


def tokens(text: str) -> list[str]:
    return [token.text.casefold() for token in NLP(text[:100_000]) if token.is_alpha]


def extract_skills(text: str) -> list[str]:
    normalized = text.casefold()
    return sorted(
        [
            display
            for key, display in SKILL_LOOKUP.items()
            if re.search(rf"(?<![a-z0-9]){re.escape(key)}(?![a-z0-9])", normalized)
        ],
        key=str.casefold,
    )

FEATURE_NAMES = (
    "tfidf_cosine",
    "required_skill_coverage",
    "preferred_skill_coverage",
    "resume_skill_count",
    "resume_word_count_log",
    "job_word_count_log",
    "experience_evidence",
    "project_evidence",
)


def build_feature_vector(
    resume_text: str,
    job_text: str,
    required_skills: list[str] | None = None,
    preferred_skills: list[str] | None = None,
) -> np.ndarray:
    """Return explainable numeric features for a resume/role pair."""
    resume_skills = {skill.casefold() for skill in extract_skills(resume_text)}
    detected_job_skills = {skill.casefold() for skill in extract_skills(job_text)}
    required = {skill.casefold() for skill in (required_skills or [])} or detected_job_skills
    preferred = {skill.casefold() for skill in (preferred_skills or [])}

    vectorizer = TfidfVectorizer(
        tokenizer=tokens,
        token_pattern=None,
        lowercase=False,
        ngram_range=(1, 2),
        max_features=4000,
    )
    try:
        matrix = vectorizer.fit_transform([resume_text, job_text])
        similarity = float(cosine_similarity(matrix[0:1], matrix[1:2])[0, 0])
    except ValueError:
        similarity = 0.0

    required_coverage = len(resume_skills & required) / max(1, len(required))
    preferred_coverage = len(resume_skills & preferred) / max(1, len(preferred)) if preferred else 0.0
    normalized = resume_text.casefold()
    experience_evidence = float(bool(re.search(r"\b(experience|employment|internship|worked|years)\b", normalized)))
    project_evidence = float(bool(re.search(r"\b(project|portfolio|built|implemented|developed)\b", normalized)))

    return np.asarray(
        [[
            similarity,
            required_coverage,
            preferred_coverage,
            min(len(resume_skills), 40) / 40,
            np.log1p(len(tokens(resume_text))) / 10,
            np.log1p(len(tokens(job_text))) / 10,
            experience_evidence,
            project_evidence,
        ]],
        dtype=float,
    )


def feature_record(
    resume_text: str,
    job_text: str,
    required_skills: list[str] | None = None,
    preferred_skills: list[str] | None = None,
) -> dict[str, Any]:
    return dict(zip(FEATURE_NAMES, build_feature_vector(resume_text, job_text, required_skills, preferred_skills)[0].tolist()))
