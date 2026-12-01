from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import stat
import subprocess
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any
from urllib.parse import quote
import zipfile

import numpy as np
import pandas as pd
import pymupdf
import psycopg
import spacy
from docx import Document
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from psycopg.rows import dict_row
from psycopg.errors import UniqueViolation

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = DATA_DIR / "talentsync_local.sqlite"
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_BATCH_BYTES = 40 * 1024 * 1024
MAX_BATCH_FILES = 100
MAX_ARCHIVE_BYTES = 80 * 1024 * 1024
logger = logging.getLogger(__name__)
load_dotenv(ROOT / ".env")
PG_PASSWORD = os.getenv("TALENTSYNC_DB_PASSWORD", "")
DATABASE_URL = os.getenv("TALENTSYNC_DATABASE_URL") or os.getenv("DATABASE_URL", "")
USE_POSTGRES = bool(DATABASE_URL or PG_PASSWORD)

SKILL_TERMS = {
    "Python", "Java", "JavaScript", "TypeScript", "C", "C++", "C#", "Go", "Rust", "Kotlin",
    "Swift", "PHP", "Ruby", "SQL", "HTML", "CSS", "React", "Angular", "Vue", "Next.js",
    "Node.js", "Express", "FastAPI", "Django", "Flask", "Spring Boot", "ASP.NET", "REST API",
    "GraphQL", "Git", "Docker", "Kubernetes", "AWS", "Azure", "GCP", "Terraform", "Linux",
    "CI/CD", "PostgreSQL", "MySQL", "SQLite", "MongoDB", "Redis", "Pandas", "NumPy",
    "Scikit-learn", "TensorFlow", "PyTorch", "Machine Learning", "Deep Learning", "NLP",
    "Data Analysis", "Data Visualization", "Power BI", "Tableau", "Excel", "Figma", "Agile",
    "Scrum", "Project Management", "Product Strategy", "Communication", "Leadership",
    "Research", "Problem Solving", "Customer Service", "Sales", "Marketing",
}
SKILL_LOOKUP = {term.casefold(): term for term in SKILL_TERMS}
SECTION_PATTERNS = {
    "summary": r"(?im)^\s*(professional\s+summary|summary|profile|objective)\s*:?\s*$",
    "skills": r"(?im)^\s*(technical\s+skills|core\s+skills|skills|competencies)\s*:?\s*$",
    "experience": r"(?im)^\s*(work\s+experience|professional\s+experience|experience|employment\s+history)\s*:?\s*$",
    "education": r"(?im)^\s*(education|academic\s+background|qualifications)\s*:?\s*$",
    "projects": r"(?im)^\s*(selected\s+projects|projects|personal\s+projects)\s*:?\s*$",
    "certifications": r"(?im)^\s*(certifications|certificates|licenses)\s*:?\s*$",
}
ACTION_VERBS = {
    "built", "created", "designed", "developed", "delivered", "improved", "increased",
    "reduced", "launched", "led", "managed", "automated", "implemented", "optimized",
    "analyzed", "organized", "deployed", "increased", "saved",
}
STOP_WORDS = {
    "the", "and", "for", "with", "you", "our", "will", "are", "from", "this", "that",
    "have", "has", "not", "but", "all", "any", "can", "your", "who", "what", "when",
    "where", "into", "about", "their", "they", "them", "role", "work", "team",
}
ROADMAPS = {
    "Python": ["Python for Everybody — University of Michigan", "Automate the Boring Stuff with Python"],
    "SQL": ["SQLBolt interactive lessons", "Mode SQL Tutorial"],
    "React": ["React official Learn documentation", "Build a small accessible React project"],
    "TypeScript": ["TypeScript Handbook", "Convert a JavaScript project to TypeScript"],
    "Docker": ["Docker Getting Started guide", "Containerize a small web service"],
    "AWS": ["AWS Skill Builder cloud essentials", "Deploy a small app using AWS Free Tier"],
    "Machine Learning": ["Scikit-learn MOOC", "Build and evaluate a small supervised model"],
    "Data Analysis": ["Kaggle Learn: Data Cleaning", "Explore a public dataset with pandas"],
}

try:
    NLP = spacy.load("en_core_web_sm")
except OSError:
    NLP = spacy.blank("en")

app = FastAPI(title="TalentSync AI Local API", version="1.0.0")


def configured_cors_origins(value: str | None = None) -> list[str]:
    configured = os.getenv("TALENTSYNC_CORS_ORIGINS", "") if value is None else value
    origins = [origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()]
    return origins or ["http://localhost:3000", "http://127.0.0.1:3000"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=configured_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
bearer = HTTPBearer(auto_error=False)


class PostgresCursor:
    def __init__(self, cursor: psycopg.Cursor[Any], lastrowid: int | None = None):
        self.cursor = cursor
        self.lastrowid = lastrowid

    @property
    def rowcount(self) -> int:
        return self.cursor.rowcount

    def fetchone(self) -> dict[str, Any] | None:
        return self.cursor.fetchone()

    def fetchall(self) -> list[dict[str, Any]]:
        return self.cursor.fetchall()


class PostgresConnection:
    def __init__(self) -> None:
        if DATABASE_URL:
            self.connection = psycopg.connect(DATABASE_URL, row_factory=dict_row)
        else:
            self.connection = psycopg.connect(
                host=os.getenv("TALENTSYNC_DB_HOST", "localhost"),
                port=int(os.getenv("TALENTSYNC_DB_PORT", "5432")),
                dbname=os.getenv("TALENTSYNC_DB_NAME", "talentsync"),
                user=os.getenv("TALENTSYNC_DB_USER", "postgres"),
                password=PG_PASSWORD,
                row_factory=dict_row,
            )

    def __enter__(self) -> PostgresConnection:
        return self

    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> None:
        if exc_type is None:
            self.connection.commit()
        else:
            self.connection.rollback()
        self.connection.close()

    def execute(self, query: str, params: tuple[Any, ...] = ()) -> PostgresCursor:
        normalized = query.replace("?", "%s")
        returns_id = bool(re.match(
            r"\s*INSERT\s+INTO\s+(users|resumes|jobs|candidates|analyses)\b",
            normalized,
            flags=re.IGNORECASE,
        ))
        if returns_id:
            normalized = normalized.rstrip().rstrip(";") + " RETURNING id"
        cursor = self.connection.execute(normalized, params)
        lastrowid = None
        if returns_id:
            row = cursor.fetchone()
            lastrowid = row["id"] if row else None
        return PostgresCursor(cursor, lastrowid)

    def executemany(self, query: str, params: list[tuple[Any, ...]]) -> PostgresCursor:
        cursor = self.connection.cursor()
        cursor.executemany(query.replace("?", "%s"), params)
        return PostgresCursor(cursor)

    def executescript(self, script: str) -> None:
        postgres_script = script.replace(
            "INTEGER PRIMARY KEY",
            "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY",
        ).replace("BLOB", "BYTEA")
        for statement in postgres_script.split(";"):
            if statement.strip():
                self.connection.execute(statement)


def connect() -> sqlite3.Connection | PostgresConnection:
    if USE_POSTGRES:
        return PostgresConnection()
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_db() -> None:
    with connect() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('candidate', 'recruiter')),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS resumes (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                filename TEXT NOT NULL,
                text TEXT NOT NULL,
                analysis TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS jobs (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                company TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL,
                required_skills TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS candidates (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                email TEXT NOT NULL DEFAULT '',
                resume_text TEXT NOT NULL,
                match_score INTEGER,
                match_data TEXT,
                shortlisted INTEGER NOT NULL DEFAULT 0,
                shortlist_source TEXT NOT NULL DEFAULT '',
                review_status TEXT NOT NULL DEFAULT 'Pending review',
                resume_filename TEXT NOT NULL DEFAULT '',
                resume_content BLOB,
                profile_data TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS analyses (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                resume_id INTEGER REFERENCES resumes(id) ON DELETE SET NULL,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        if USE_POSTGRES:
            db.execute("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS required_skills TEXT NOT NULL DEFAULT '[]'")
            db.execute("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS shortlist_source TEXT NOT NULL DEFAULT ''")
            db.execute("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'Pending review'")
            db.execute("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS resume_filename TEXT NOT NULL DEFAULT ''")
            db.execute("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS resume_content BYTEA")
            db.execute("ALTER TABLE candidates ADD COLUMN IF NOT EXISTS profile_data TEXT NOT NULL DEFAULT '{}'")
        else:
            migrations = {
                "jobs": {"required_skills": "TEXT NOT NULL DEFAULT '[]'"},
                "candidates": {
                    "shortlist_source": "TEXT NOT NULL DEFAULT ''",
                    "review_status": "TEXT NOT NULL DEFAULT 'Pending review'",
                    "resume_filename": "TEXT NOT NULL DEFAULT ''",
                    "resume_content": "BLOB",
                    "profile_data": "TEXT NOT NULL DEFAULT '{}'",
                },
            }
            for table, columns in migrations.items():
                existing = {row["name"] for row in db.execute(f"PRAGMA table_info({table})").fetchall()}
                for column, declaration in columns.items():
                    if column not in existing:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declaration}")


initialize_db()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def password_digest(password: str, salt: bytes | None = None) -> str:
    actual_salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), actual_salt, 240_000)
    return f"{actual_salt.hex()}:{digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, digest_hex = stored.split(":", 1)
        return secrets.compare_digest(
            password_digest(password, bytes.fromhex(salt_hex)).split(":", 1)[1],
            digest_hex,
        )
    except (ValueError, TypeError):
        return False


def get_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict[str, Any]:
    if not credentials:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    with connect() as db:
        row = db.execute(
            "SELECT users.id, users.name, users.email, users.role "
            "FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token = ?",
            (credentials.credentials,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return dict(row)


def require_role(role: str):
    def dependency(user: dict[str, Any] = Depends(get_user)) -> dict[str, Any]:
        if user["role"] != role:
            raise HTTPException(status_code=403, detail=f"This action requires a {role} account.")
        return user
    return dependency


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=200)
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(pattern="^(candidate|recruiter)$")


class LoginRequest(BaseModel):
    email: str
    password: str


class ResumeSaveRequest(BaseModel):
    name: str = Field(default="My resume", max_length=120)
    filename: str = Field(default="edited-resume.txt", max_length=255)
    text: str = Field(max_length=200_000)


class JobRequest(BaseModel):
    title: str = Field(min_length=2, max_length=150)
    company: str = Field(default="", max_length=150)
    description: str = Field(min_length=30, max_length=20_000)
    required_skills: list[str] = Field(default_factory=list, max_length=100)


class MatchRequest(BaseModel):
    resume_id: int
    job_id: int


class CandidateTargetMatchRequest(BaseModel):
    resume_id: int
    job_title: str = Field(min_length=2, max_length=150)
    company: str = Field(default="", max_length=150)
    job_description: str = Field(min_length=30, max_length=20_000)
    required_skills: list[str] = Field(default_factory=list, max_length=100)
    preferred_skills: list[str] = Field(default_factory=list, max_length=100)


class DirectMatchRequest(BaseModel):
    resume_text: str = Field(max_length=200_000)
    job_title: str = Field(min_length=2, max_length=150)
    company: str = Field(default="", max_length=150)
    job_description: str = Field(min_length=30, max_length=20_000)
    job_link: str = Field(default="", max_length=2048)
    required_skills: list[str] = Field(default_factory=list, max_length=100)
    preferred_skills: list[str] = Field(default_factory=list, max_length=100)


class ShortlistRequest(BaseModel):
    shortlisted: bool


class AIShortlistRequest(BaseModel):
    limit: int = Field(ge=0, le=500)


class JobSkillsRequest(BaseModel):
    required_skills: list[str] = Field(default_factory=list, max_length=100)


class CandidateProfileRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=80)
    skills: list[str] = Field(default_factory=list, max_length=100)
    education: str = Field(default="", max_length=6000)
    experience: str = Field(default="", max_length=6000)
    projects: str = Field(default="", max_length=6000)
    certifications: str = Field(default="", max_length=6000)


def normalize_extracted_text(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [re.sub(r"[^\S\n]+", " ", line).strip() for line in text.split("\n")]
    normalized = "\n".join(lines)
    normalized = re.sub(r"\n{3,}", "\n\n", normalized).strip()
    return normalized[:200_000]


def has_readable_content(text: str) -> bool:
    return any(character.isalnum() for character in text)


def _docx_blocks(parent: Any):
    container = getattr(parent, "_element", None)
    if container is None:
        container = getattr(parent, "_tc")
    container = getattr(container, "body", container)
    for child in container.iterchildren():
        if isinstance(child, CT_P):
            yield Paragraph(child, parent)
        elif isinstance(child, CT_Tbl):
            yield Table(child, parent)


def _docx_container_text(parent: Any) -> list[str]:
    parts: list[str] = []
    for block in _docx_blocks(parent):
        if isinstance(block, Paragraph):
            if block.text.strip():
                parts.append(block.text)
        else:
            for row in block.rows:
                cell_text: list[str] = []
                for cell in row.cells:
                    nested = _docx_container_text(cell)
                    if nested:
                        cell_text.append(" ".join(nested))
                if cell_text:
                    parts.append(" | ".join(cell_text))
    return parts


def _tesseract_executable() -> str | None:
    executable = shutil.which("tesseract")
    if executable:
        return executable
    windows_default = Path("C:/Program Files/Tesseract-OCR/tesseract.exe")
    return str(windows_default) if windows_default.is_file() else None


def _page_image_coverage(page: pymupdf.Page) -> float:
    page_area = max(page.rect.width * page.rect.height, 1)
    image_area = 0.0
    for image in page.get_images(full=True):
        for rectangle in page.get_image_rects(image[0]):
            image_area += rectangle.width * rectangle.height
    return min(image_area / page_area, 1.0)


def _run_tesseract_ocr(page: pymupdf.Page, executable: str) -> str:
    image = page.get_pixmap(dpi=220, alpha=False).tobytes("png")
    completed = subprocess.run(
        [executable, "stdin", "stdout", "-l", "eng", "--psm", "6"],
        input=image,
        capture_output=True,
        check=False,
        timeout=45,
    )
    if completed.returncode != 0:
        raise RuntimeError(f"Tesseract exited with status {completed.returncode}.")
    return completed.stdout.decode("utf-8", errors="replace")


def _text_quality_is_sparse(text: str) -> bool:
    return len(text.strip()) < 50 or len(re.findall(r"\w+", text)) < 8


def extract_document(filename: str, content: bytes) -> dict[str, Any]:
    safe_filename = Path(filename or "resume").name[:255]
    suffix = Path(safe_filename).suffix.casefold()
    file_types = {
        ".pdf": "PDF",
        ".docx": "DOCX",
        ".txt": "TXT",
        ".md": "Markdown",
    }
    if suffix not in file_types:
        raise HTTPException(
            status_code=415,
            detail="Unsupported file format. Upload a PDF, DOCX, TXT, or Markdown resume.",
        )
    if not content:
        raise HTTPException(status_code=422, detail="This document appears to be empty.")

    text = ""
    page_count: int | None = None
    extraction_status = "text"
    warning: str | None = None
    ocr_attempted = False

    if suffix == ".pdf":
        try:
            with pymupdf.open(stream=content, filetype="pdf") as document:
                if document.needs_pass:
                    raise HTTPException(
                        status_code=422,
                        detail="This PDF is password-protected. Remove its password and upload it again.",
                    )
                page_count = document.page_count
                if page_count == 0:
                    raise HTTPException(status_code=422, detail="This PDF appears to be empty.")
                page_text: list[str] = []
                sparse_image_pages: list[int] = []
                for page_number, page in enumerate(document):
                    extracted = page.get_text("text", sort=True)
                    page_text.append(extracted)
                    if _text_quality_is_sparse(extracted) and _page_image_coverage(page) >= 0.18:
                        sparse_image_pages.append(page_number)
                if sparse_image_pages:
                    executable = _tesseract_executable()
                    if not executable:
                        logger.warning("Scanned PDF detected; Tesseract OCR is not installed.")
                        raise HTTPException(
                            status_code=422,
                            detail=(
                                "This PDF appears to be scanned and contains little selectable text. "
                                "OCR is unavailable. Install Tesseract OCR and restart TalentSync, "
                                "or upload a text-based PDF."
                            ),
                        )
                    ocr_attempted = True
                    for page_number in sparse_image_pages:
                        try:
                            recognized = _run_tesseract_ocr(document[page_number], executable)
                        except (OSError, RuntimeError, subprocess.TimeoutExpired):
                            logger.exception("Local OCR failed for PDF page %s.", page_number + 1)
                            raise HTTPException(
                                status_code=422,
                                detail=(
                                    "We couldn't extract text from this scanned PDF using local OCR. "
                                    "Check the document or upload a text-based PDF."
                                ),
                            ) from None
                        if has_readable_content(normalize_extracted_text(recognized)):
                            page_text[page_number] = recognized
                            extraction_status = "ocr"
                text = "\n\n".join(page_text)
        except HTTPException:
            raise
        except Exception:
            logger.exception("PDF parsing failed during resume extraction.")
            raise HTTPException(
                status_code=422,
                detail=(
                    "We couldn't extract text from this PDF. The file may be corrupted or "
                    "unsupported. Try exporting it again as a text-based PDF."
                ),
            ) from None
    elif suffix == ".docx":
        try:
            document = Document(io.BytesIO(content))
            parts = _docx_container_text(document)
            seen_headers: set[int] = set()
            seen_footers: set[int] = set()
            for section in document.sections:
                for container, seen in (
                    (section.header, seen_headers),
                    (section.footer, seen_footers),
                ):
                    identity = id(container._element)
                    if identity not in seen:
                        seen.add(identity)
                        parts.extend(_docx_container_text(container))
            text = "\n".join(parts)
        except Exception:
            logger.exception("DOCX parsing failed during resume extraction.")
            raise HTTPException(
                status_code=422,
                detail=(
                    "We couldn't extract text from this DOCX. The file may be corrupted, "
                    "or its content may be stored in an unsupported embedded object."
                ),
            ) from None
    else:
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            logger.exception("Text document is not valid UTF-8.")
            raise HTTPException(
                status_code=422,
                detail="We couldn't read this text file. Save it as UTF-8 and upload it again.",
            ) from None

    normalized = normalize_extracted_text(text)
    if not has_readable_content(normalized):
        if suffix == ".pdf":
            if ocr_attempted:
                detail = (
                    "We couldn't extract readable text from this scanned PDF using local OCR. "
                    "Check the document or upload a text-based PDF."
                )
            else:
                detail = "This PDF appears to be empty or contains no extractable text."
        elif suffix == ".docx":
            detail = (
                "This DOCX contains no extractable text. If its content is in an image or "
                "embedded object, copy the text into the document or upload a text-based PDF."
            )
        else:
            detail = "This document appears to be empty."
        raise HTTPException(status_code=422, detail=detail)

    if _text_quality_is_sparse(normalized):
        warning = (
            "Only a small amount of text was extracted. Review the preview to confirm it is "
            "complete; short resumes are allowed."
        )
    return {
        "filename": safe_filename,
        "fileType": file_types[suffix],
        "pageCount": page_count,
        "extractionStatus": extraction_status,
        "qualityWarning": warning,
        "text": normalized,
    }


def extract_text(filename: str, content: bytes) -> str:
    return extract_document(filename, content)["text"]


def _resume_sections(text: str) -> dict[str, str]:
    lines = text.splitlines()
    headings: list[tuple[int, str]] = []
    for index, line in enumerate(lines):
        for section, pattern in SECTION_PATTERNS.items():
            if re.match(pattern, line):
                headings.append((index, section))
                break
    result: dict[str, str] = {}
    for position, (start, section) in enumerate(headings):
        end = headings[position + 1][0] if position + 1 < len(headings) else len(lines)
        value = "\n".join(lines[start + 1:end]).strip()
        if value:
            result[section] = value[:6000]
    return result


def extract_candidate_profile(text: str, csv_details: dict[str, str] | None = None) -> dict[str, Any]:
    details = csv_details or {}
    email_match = re.search(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b", text)
    phone_match = re.search(r"(?:\+?\d[\d\s().-]{7,}\d)", text)
    first_line = next((line.strip() for line in text.splitlines() if line.strip()), "")
    name_is_plausible = (
        1 < len(first_line.split()) <= 5
        and len(first_line) <= 80
        and not re.search(r"[@\d]|https?://", first_line, re.I)
        and not any(skill in first_line.casefold() for skill in SKILL_LOOKUP)
        and not re.search(r"\b(engineer|developer|analyst|designer|manager|consultant|specialist|architect|scientist|intern|director|lead|student)\b", first_line, re.I)
        and first_line.casefold() not in {
            "resume", "cv", "professional resume", "curriculum vitae", "professional summary", "summary", "profile",
            "experience", "education", "skills",
        }
    )
    sections = _resume_sections(text)
    return {
        "name": details.get("name") or (first_line if name_is_plausible else "Unavailable"),
        "email": details.get("email") or (email_match.group(0) if email_match else ""),
        "phone": details.get("phone") or (phone_match.group(0) if phone_match else ""),
        "skills": extract_skills(text),
        "education": sections.get("education", ""),
        "experience": sections.get("experience", ""),
        "projects": sections.get("projects", ""),
        "certifications": sections.get("certifications", ""),
    }


def validate_resume_text(text: str) -> str:
    normalized = normalize_extracted_text(text)
    if not has_readable_content(normalized):
        raise HTTPException(status_code=422, detail="This document appears to be empty.")
    return normalized


def tokens(text: str) -> list[str]:
    return [
        token.text.casefold()
        for token in NLP(text[:100_000])
        if token.is_alpha or token.text.casefold() in {"c++", "c#", "ci/cd"}
    ]


def extract_skills(text: str) -> list[str]:
    normalized = text.casefold()
    found = [display for key, display in SKILL_LOOKUP.items() if re.search(
        rf"(?<![a-z0-9]){re.escape(key)}(?![a-z0-9])", normalized
    )]
    return sorted(found, key=str.casefold)


def section_presence(text: str) -> dict[str, bool]:
    return {name: bool(re.search(pattern, text)) for name, pattern in SECTION_PATTERNS.items()}


def analyze_resume(text: str) -> dict[str, Any]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    lower = text.casefold()
    sections = section_presence(text)
    skills = extract_skills(text)
    has_email = bool(re.search(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b", text))
    has_phone = bool(re.search(r"(?:\+?\d[\d\s().-]{7,}\d)", text))
    quantified = len(re.findall(
        r"\b\d+(?:\.\d+)?\s*(?:%|percent\b|[km]\b|users?\b|clients?\b|days?\b|weeks?\b|months?\b|years?\b|hours?\b)",
        lower,
    ))
    action_lines = [
        line for line in lines
        if re.match(r"[-•*]?\s*(?:" + "|".join(ACTION_VERBS) + r")\b", line.casefold())
    ]
    bullet_count = sum(line.startswith(("-", "•", "*")) for line in lines)
    average_words = float(np.mean([len(line.split()) for line in lines])) if lines else 0.0
    words = tokens(text)
    unique_ratio = len(set(words)) / max(1, len(words))
    readability = max(0, min(100, round(100 - max(0, average_words - 22) * 2 - max(0, 0.3 - unique_ratio) * 100)))

    section_count = sum(sections.values())
    completeness = round(section_count / len(sections) * 100)
    components = {
        "Completeness": completeness,
        "Skills": min(100, round(len(skills) / 12 * 100)),
        "Experience": min(100, 100 if sections["experience"] and len(text) > 800 else 65 if sections["experience"] else 15),
        "Projects": min(100, 100 if sections["projects"] else 35 if re.search(r"\b(project|built|created)\b", lower) else 0),
        "Education": 100 if sections["education"] else 20,
        "Readability": readability,
        "Impact": min(100, round((quantified * 18 + min(len(action_lines), 4) * 8 + min(bullet_count, 4) * 4))),
    }
    weights = {"Completeness": .20, "Skills": .18, "Experience": .18, "Projects": .12, "Education": .10, "Readability": .10, "Impact": .12}
    score = round(sum(components[key] * weights[key] for key in weights))

    strengths: list[str] = []
    if skills:
        strengths.append(f"Lists {len(skills)} recognizable skills, including {', '.join(skills[:5])}.")
    if sections["experience"]:
        strengths.append("Includes a dedicated experience section.")
    if quantified:
        strengths.append(f"Contains {quantified} measurable result(s) or scale indicators.")
    if action_lines:
        strengths.append(f"Uses action-led language in {len(action_lines)} experience/project line(s).")
    if has_email:
        strengths.append("Includes an email contact.")
    if sections["projects"]:
        strengths.append("Has a dedicated projects section that can demonstrate applied work.")

    weaknesses: list[str] = []
    for section, present in sections.items():
        if not present:
            weaknesses.append(f"Missing a clearly labeled {section} section.")
    if not has_email:
        weaknesses.append("No email address was detected in the document text.")
    if not quantified:
        weaknesses.append("No measurable outcomes were detected in the resume text.")
    if len(text) < 700:
        weaknesses.append("The resume is short; add relevant detail where evidence is available.")
    if average_words > 25:
        weaknesses.append("Some lines are long; concise bullets may improve scanability.")

    suggestions: list[str] = []
    if not sections["summary"]:
        suggestions.append("Add a short professional summary describing your focus and strongest relevant evidence.")
    if not sections["skills"]:
        suggestions.append("Add a skills section using technologies and methods you can substantiate.")
    if not sections["projects"]:
        suggestions.append("Add 1–3 relevant projects and describe your contribution, tools, and outcome.")
    if not sections["experience"]:
        suggestions.append("Add relevant work, internship, volunteer, or academic experience with clear dates.")
    if not quantified:
        suggestions.append("Where truthful, quantify outcomes with scale, time saved, users served, or quality improvements.")
    if not has_email:
        suggestions.append("Add a professional email address to the contact section.")
    if sections["education"] and not sections["experience"] and not sections["projects"]:
        suggestions.append("Connect coursework or labs to practical projects so readers can see applied skills.")
    if not suggestions:
        suggestions.append("Tailor the strongest evidence and terminology to each target role without adding unsupported claims.")

    return {
        "score": score,
        "components": components,
        "weights": weights,
        "scoreExplanation": "Weighted profile-readiness rubric: completeness 20%, skills 18%, experience 18%, projects 12%, education 10%, readability 10%, impact evidence 12%. It is a writing-feedback signal, not a validated ATS or hiring prediction.",
        "sections": sections,
        "skills": skills,
        "strengths": strengths,
        "weaknesses": weaknesses,
        "suggestions": suggestions,
        "metrics": {"wordCount": len(words), "lineCount": len(lines), "quantifiedEvidence": quantified, "actionLedLines": len(action_lines), "emailFound": has_email, "phoneFound": has_phone},
    }


def match_texts(
    resume_text: str,
    job_text: str,
    required_skills: list[str] | None = None,
    preferred_skills: list[str] | None = None,
) -> dict[str, Any]:
    from ml.inference.predict import predict_relevance

    vectorizer = TfidfVectorizer(
        tokenizer=tokens,
        token_pattern=None,
        lowercase=False,
        ngram_range=(1, 2),
        max_features=6000,
    )
    try:
        matrix = vectorizer.fit_transform([resume_text, job_text])
        semantic = float(cosine_similarity(matrix[0:1], matrix[1:2])[0, 0])
    except ValueError:
        semantic = 0.0
    job_skills: list[str] = []
    seen_job_skills: set[str] = set()
    for skill in [*(required_skills or []), *extract_skills(job_text)]:
        normalized_skill = skill.strip()
        key = normalized_skill.casefold()
        if normalized_skill and key not in seen_job_skills:
            seen_job_skills.add(key)
            job_skills.append(normalized_skill)
    preferred = list(dict.fromkeys(skill.strip() for skill in (preferred_skills or []) if skill.strip()))
    resume_text_lower = resume_text.casefold()
    present = [
        skill for skill in job_skills
        if re.search(rf"(?<![a-z0-9]){re.escape(skill.casefold())}(?![a-z0-9])", resume_text_lower)
    ]
    present_keys = {skill.casefold() for skill in present}
    missing = [skill for skill in job_skills if skill.casefold() not in present_keys]
    skill_ratio = len(present) / len(job_skills) if job_skills else 0.0
    baseline_score = round(max(0, min(100, semantic * 55 + skill_ratio * 45)))
    model_score = predict_relevance(resume_text, job_text, job_skills, preferred)
    if model_score is None:
        score = baseline_score
        engine = "TF-IDF baseline"
    else:
        score = round(model_score)
        engine = "synthetic development relevance model"
    resume_lines = [line.strip(" •\t-*") for line in resume_text.splitlines() if len(line.split()) >= 5]
    relevant_evidence = [
        line[:280]
        for line in resume_lines
        if any(token in line.casefold() for token in [skill.casefold() for skill in present])
    ][:6]
    experience_evidence = [
        line[:280] for line in resume_lines
        if re.search(r"\b(experience|employment|internship|worked|years|led|managed)\b", line, re.I)
    ][:4]
    project_evidence = [
        line[:280] for line in resume_lines
        if re.search(r"\b(project|portfolio|built|implemented|developed)\b", line, re.I)
    ][:4]
    role_tokens = [
        term for term in tokens(job_text)
        if len(term) >= 4 and term not in STOP_WORDS and term not in {word for word in tokens(resume_text)}
    ]
    keywords = list(dict.fromkeys(role_tokens))[:12]
    return {
        "score": score,
        "baselineScore": baseline_score,
        "modelRelevanceScore": model_score,
        "engine": engine,
        "skillMatchPercent": round(skill_ratio * 100) if job_skills else None,
        "skillCoverageStatus": "measured" if job_skills else "no role skills listed",
        "preferredSkillMatchPercent": round(
            sum(bool(re.search(rf"(?<![a-z0-9]){re.escape(skill.casefold())}(?![a-z0-9])", resume_text_lower)) for skill in preferred)
            / max(1, len(preferred)) * 100
        ),
        "semanticSimilarity": round(semantic * 100),
        "skillsPresent": present,
        "skillsMissing": missing,
        "preferredSkills": preferred,
        "keywordsToReview": keywords,
        "relevantEvidence": relevant_evidence,
        "relevantExperience": experience_evidence,
        "relevantProjects": project_evidence,
        "strengths": [
            f"Resume text includes {skill}." for skill in present[:6]
        ] + (["Some experience-related evidence is present in the resume text."] if experience_evidence else []),
        "gaps": [
            f"{skill} was not detected in the submitted resume text." for skill in missing[:8]
        ],
        "recommendations": [
            f"If accurate, add an example showing your experience with {skill}." for skill in missing[:5]
        ] + (["Connect relevant project or experience bullets to measurable outcomes where truthful."] if not any(re.search(r"\b\d+%|\b\d+\s+(users|clients|hours|days)\b", line, re.I) for line in resume_lines) else []),
        "explanation": (
            f"Similarity score {round(semantic * 100)}% (TF-IDF cosine, 55% of baseline) and "
            + (
                f"detected skill overlap {round(skill_ratio * 100)}% (45% of baseline). "
                if job_skills else "no recognizable skills were listed in the role, so skill coverage was not scored. "
            )
            + f"The displayed score uses the {engine}; it is not a hiring probability or a validated job-performance prediction."
        ),
    }


def row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return dict(row)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "engine": "local-tfidf",
        "database": "postgresql" if USE_POSTGRES else "sqlite",
    }


@app.post("/api/auth/register")
def register(payload: RegisterRequest) -> dict[str, Any]:
    email = payload.email.strip().casefold()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    try:
        with connect() as db:
            cursor = db.execute(
                "INSERT INTO users(name,email,password_hash,role,created_at) VALUES(?,?,?,?,?)",
                (payload.name.strip(), email, password_digest(payload.password), payload.role, now_iso()),
            )
            user_id = cursor.lastrowid
            token = secrets.token_urlsafe(36)
            db.execute("INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)", (token, user_id, now_iso()))
    except (sqlite3.IntegrityError, UniqueViolation) as exc:
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc
    return {"token": token, "user": {"id": user_id, "name": payload.name.strip(), "email": email, "role": payload.role}}


@app.post("/api/auth/login")
def login(payload: LoginRequest) -> dict[str, Any]:
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE email = ?", (payload.email.strip().casefold(),)).fetchone()
        if not row or not verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Email or password is incorrect.")
        token = secrets.token_urlsafe(36)
        db.execute("INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)", (token, row["id"], now_iso()))
    return {"token": token, "user": {"id": row["id"], "name": row["name"], "email": row["email"], "role": row["role"]}}


@app.get("/api/auth/me")
def me(user: dict[str, Any] = Depends(get_user)) -> dict[str, Any]:
    return user


@app.post("/api/auth/logout")
def logout(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    _user: dict[str, Any] = Depends(get_user),
) -> dict[str, bool]:
    with connect() as db:
        db.execute("DELETE FROM sessions WHERE token = ?", (credentials.credentials,))
    return {"ok": True}


@app.post("/api/resumes/upload")
async def upload_resume(
    file: UploadFile = File(...),
    _user: dict[str, Any] = Depends(require_role("candidate")),
) -> dict[str, Any]:
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Resume uploads must be 8 MB or smaller.")
    filename = Path(file.filename or "resume").name[:255]
    return extract_document(filename, content)


@app.post("/api/workflow/resume/upload")
async def upload_workflow_resume(file: UploadFile = File(...)) -> dict[str, Any]:
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Resume uploads must be 8 MB or smaller.")
    filename = Path(file.filename or "resume").name[:255]
    return extract_document(filename, content)


@app.post("/api/workflow/match")
def workflow_match(payload: DirectMatchRequest) -> dict[str, Any]:
    resume_text = validate_resume_text(payload.resume_text)
    role_text = f"{payload.job_title}\n{payload.company}\n{payload.job_description}"
    result = match_texts(
        resume_text,
        role_text,
        payload.required_skills,
        payload.preferred_skills,
    )
    result["job"] = {
        "title": payload.job_title,
        "company": payload.company,
        "link": payload.job_link,
    }
    result["resumeAnalysis"] = analyze_resume(resume_text)
    result["scoringMethod"] = {
        "baseline": "TF-IDF cosine similarity and detected skills overlap",
        "model": "Optional locally trained regressor; absent model falls back to baseline",
        "decisionNotice": "Screening assistance only. The score is not a hiring probability.",
    }
    return result


@app.post("/api/workflow/screen")
async def workflow_screen(
    file: UploadFile = File(...),
    job_title: str = Form(min_length=2, max_length=150),
    company: str = Form(default="", max_length=150),
    job_description: str = Form(min_length=30, max_length=20_000),
    required_skills: str = Form(default="[]", max_length=10_000),
    preferred_skills: str = Form(default="[]", max_length=10_000),
) -> dict[str, Any]:
    content = await file.read(MAX_UPLOAD_BYTES * 5 + 1)
    if len(content) > MAX_UPLOAD_BYTES * 5:
        raise HTTPException(status_code=413, detail="CSV uploads must be 40 MB or smaller.")
    if Path(file.filename or "").suffix.casefold() != ".csv":
        raise HTTPException(status_code=415, detail="Upload a CSV file.")
    try:
        required = json.loads(required_skills)
        preferred = json.loads(preferred_skills)
        if not isinstance(required, list) or not isinstance(preferred, list):
            raise ValueError("Skill values must be JSON arrays.")
        frame = pd.read_csv(io.BytesIO(content)).fillna("")
    except (pd.errors.ParserError, UnicodeDecodeError, ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=422, detail=f"Could not read the screening input: {exc}") from exc
    if frame.empty:
        raise HTTPException(status_code=422, detail="CSV has no applicant rows.")
    frame.columns = [
        re.sub(r"[^a-z0-9]+", "_", str(column).casefold()).strip("_")
        for column in frame.columns
    ]
    name_keys = {"name", "candidate", "candidate_name", "full_name", "fullname"}
    email_keys = {"email", "email_address", "candidate_email"}
    resume_keys = {"resume", "resume_text", "cv", "profile", "summary"}
    supporting_keys = {"skills", "education", "experience", "projects", "certifications", "work_experience"}
    seen_email: set[str] = set()
    seen_resume: set[str] = set()
    invalid_rows: list[dict[str, Any]] = []
    ranked: list[dict[str, Any]] = []
    role_text = f"{job_title}\n{company}\n{job_description}"
    for row_index, row in enumerate(frame.to_dict(orient="records"), start=2):
        values = {str(key): str(value).strip() for key, value in row.items()}
        name = next((values[key] for key in name_keys if values.get(key)), f"Applicant row {row_index}")
        email = next((values[key] for key in email_keys if values.get(key)), "")
        resume_text = next((values[key] for key in resume_keys if values.get(key)), "")
        if not resume_text:
            resume_text = "\n".join(
                f"{key}: {values[key]}" for key in supporting_keys if values.get(key)
            )
        normalized_resume = re.sub(r"\s+", " ", resume_text).casefold()
        normalized_email = email.casefold()
        if len(resume_text.strip()) < 30:
            invalid_rows.append({"row": row_index, "name": name, "reason": "Resume text or relevant skills/experience fields need at least 30 characters."})
            continue
        if (normalized_email and normalized_email in seen_email) or normalized_resume in seen_resume:
            invalid_rows.append({"row": row_index, "name": name, "reason": "Duplicate email or resume text in this upload."})
            continue
        seen_email.add(normalized_email)
        seen_resume.add(normalized_resume)
        score_data = match_texts(resume_text, role_text, required, preferred)
        ranked.append({
            "id": len(ranked) + 1,
            "rank": 0,
            "name": name[:120],
            "email": email[:200],
            "score": score_data["score"],
            "baselineScore": score_data["baselineScore"],
            "modelRelevanceScore": score_data["modelRelevanceScore"],
            "engine": score_data["engine"],
            "skillMatchPercent": score_data["skillMatchPercent"],
            "semanticSimilarity": score_data["semanticSimilarity"],
            "skillsPresent": score_data["skillsPresent"],
            "skillsMissing": score_data["skillsMissing"],
            "keywordsToReview": score_data["keywordsToReview"],
            "relevantEvidence": score_data["relevantEvidence"],
            "relevantExperience": score_data["relevantExperience"],
            "relevantProjects": score_data["relevantProjects"],
            "strengths": score_data["strengths"],
            "gaps": score_data["gaps"],
            "explanation": score_data["explanation"],
            "shortlisted": False,
        })
    ranked.sort(key=lambda candidate: candidate["score"], reverse=True)
    for index, candidate in enumerate(ranked, start=1):
        candidate["rank"] = index
    return {
        "job": {"title": job_title, "company": company},
        "candidateCount": len(frame),
        "validCount": len(ranked),
        "invalidCount": len(invalid_rows),
        "invalidRows": invalid_rows[:200],
        "candidates": ranked,
        "engine": "Local ML model" if any(item["modelRelevanceScore"] is not None for item in ranked) else "TF-IDF baseline NLP similarity",
        "note": "The ranking is a screening aid only. Verify each candidate’s evidence; do not make automated rejection decisions.",
    }


@app.get("/api/resumes")
def list_resumes(user: dict[str, Any] = Depends(require_role("candidate"))) -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute(
            "SELECT id,name,filename,text,analysis,created_at,updated_at FROM resumes WHERE user_id=? ORDER BY updated_at DESC",
            (user["id"],),
        ).fetchall()
    return [{**row_to_dict(row), "analysis": json.loads(row["analysis"]) if row["analysis"] else None} for row in rows]


@app.put("/api/resumes/{resume_id}")
def update_resume(
    resume_id: int,
    payload: ResumeSaveRequest,
    user: dict[str, Any] = Depends(require_role("candidate")),
) -> dict[str, Any]:
    resume_text = validate_resume_text(payload.text)
    analysis = analyze_resume(resume_text)
    with connect() as db:
        cursor = db.execute(
            "UPDATE resumes SET name=?,filename=?,text=?,analysis=?,updated_at=? WHERE id=? AND user_id=?",
            (payload.name, payload.filename, resume_text, json.dumps(analysis), now_iso(), resume_id, user["id"]),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Resume not found.")
    return {"id": resume_id, "analysis": analysis}


@app.post("/api/resumes")
def create_resume(
    payload: ResumeSaveRequest,
    user: dict[str, Any] = Depends(require_role("candidate")),
) -> dict[str, Any]:
    resume_text = validate_resume_text(payload.text)
    analysis = analyze_resume(resume_text)
    with connect() as db:
        cursor = db.execute(
            "INSERT INTO resumes(user_id,name,filename,text,analysis,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            (user["id"], payload.name, payload.filename, resume_text, json.dumps(analysis), now_iso(), now_iso()),
        )
        resume_id = cursor.lastrowid
        db.execute(
            "INSERT INTO analyses(user_id,resume_id,kind,payload,created_at) VALUES(?,?,?,?,?)",
            (user["id"], resume_id, "resume", json.dumps(analysis), now_iso()),
        )
    return {"id": resume_id, "analysis": analysis}


@app.delete("/api/resumes/{resume_id}")
def delete_resume(resume_id: int, user: dict[str, Any] = Depends(require_role("candidate"))) -> dict[str, bool]:
    with connect() as db:
        resume = db.execute(
            "SELECT id FROM resumes WHERE id=? AND user_id=?",
            (resume_id, user["id"]),
        ).fetchone()
        if not resume:
            raise HTTPException(status_code=404, detail="Resume not found.")
        db.execute(
            "DELETE FROM analyses WHERE resume_id=? AND user_id=?",
            (resume_id, user["id"]),
        )
        db.execute("DELETE FROM resumes WHERE id=? AND user_id=?", (resume_id, user["id"]))
    return {"ok": True}


@app.get("/api/candidate/dashboard")
def candidate_dashboard(user: dict[str, Any] = Depends(require_role("candidate"))) -> dict[str, Any]:
    with connect() as db:
        resumes = db.execute(
            "SELECT id,name,filename,analysis,created_at FROM resumes WHERE user_id=? ORDER BY updated_at DESC",
            (user["id"],),
        ).fetchall()
        matches = db.execute(
            "SELECT analyses.id,analyses.payload,analyses.created_at,resumes.name "
            "FROM analyses LEFT JOIN resumes ON resumes.id=analyses.resume_id "
            "WHERE analyses.user_id=? AND analyses.kind='match' ORDER BY analyses.created_at DESC LIMIT 8",
            (user["id"],),
        ).fetchall()
    latest = json.loads(resumes[0]["analysis"]) if resumes and resumes[0]["analysis"] else None
    return {
        "resumeCount": len(resumes),
        "latestResume": {"id": resumes[0]["id"], "name": resumes[0]["name"], "score": latest["score"], "skills": latest["skills"]} if resumes and latest else None,
        "resumes": [{"id": row["id"], "name": row["name"], "filename": row["filename"], "createdAt": row["created_at"], "score": (json.loads(row["analysis"]) or {}).get("score") if row["analysis"] else None} for row in resumes],
        "recentMatches": [{"id": row["id"], "resumeName": row["name"] or "Resume", "createdAt": row["created_at"], **json.loads(row["payload"])} for row in matches],
    }


@app.delete("/api/analyses/{analysis_id}")
def delete_candidate_analysis(
    analysis_id: int,
    user: dict[str, Any] = Depends(require_role("candidate")),
) -> dict[str, bool]:
    with connect() as db:
        cursor = db.execute(
            "DELETE FROM analyses WHERE id=? AND user_id=? AND kind='match'",
            (analysis_id, user["id"]),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Saved match not found.")
    return {"ok": True}


@app.post("/api/jobs")
def create_job(payload: JobRequest, user: dict[str, Any] = Depends(require_role("recruiter"))) -> dict[str, Any]:
    required_skills = list(dict.fromkeys(skill.strip() for skill in payload.required_skills if skill.strip()))
    with connect() as db:
        cursor = db.execute(
            "INSERT INTO jobs(user_id,title,company,description,required_skills,created_at) VALUES(?,?,?,?,?,?)",
            (
                user["id"], payload.title.strip(), payload.company.strip(), payload.description.strip(),
                json.dumps(required_skills), now_iso(),
            ),
        )
    return {
        "id": cursor.lastrowid,
        "title": payload.title.strip(),
        "company": payload.company.strip(),
        "description": payload.description.strip(),
        "requiredSkills": required_skills,
    }


@app.delete("/api/jobs/{job_id}")
def delete_job(
    job_id: int,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, bool]:
    with connect() as db:
        job = db.execute(
            "SELECT id FROM jobs WHERE id=? AND user_id=?",
            (job_id, user["id"]),
        ).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        db.execute(
            "DELETE FROM candidates WHERE job_id=? AND user_id=?",
            (job_id, user["id"]),
        )
        db.execute("DELETE FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"]))
    return {"ok": True}


@app.get("/api/jobs")
def list_jobs(user: dict[str, Any] = Depends(get_user)) -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute(
            "SELECT id,title,company,description,required_skills,created_at FROM jobs WHERE user_id=? ORDER BY created_at DESC",
            (user["id"],),
        ).fetchall()
    return [
        {
            "id": row["id"], "title": row["title"], "company": row["company"],
            "description": row["description"],
            "requiredSkills": json.loads(row["required_skills"] or "[]"),
        }
        for row in rows
    ]


@app.patch("/api/jobs/{job_id}/skills")
def update_job_skills(
    job_id: int,
    payload: JobSkillsRequest,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    skills = list(dict.fromkeys(skill.strip() for skill in payload.required_skills if skill.strip()))
    with connect() as db:
        cursor = db.execute(
            "UPDATE jobs SET required_skills=? WHERE id=? AND user_id=?",
            (json.dumps(skills), job_id, user["id"]),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Job not found.")
    return {"jobId": job_id, "requiredSkills": skills}


@app.get("/api/jobs/public")
def public_jobs(user: dict[str, Any] = Depends(require_role("candidate"))) -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute(
            "SELECT id,title,company,description,created_at FROM jobs ORDER BY created_at DESC LIMIT 100"
        ).fetchall()
    return [row_to_dict(row) for row in rows]


@app.post("/api/jobs/{job_id}/screen")
def screen_candidates(
    job_id: int,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    with connect() as db:
        job = db.execute("SELECT * FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"])).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        candidates = db.execute("SELECT * FROM candidates WHERE job_id=? AND user_id=?", (job_id, user["id"])).fetchall()
        ranked: list[dict[str, Any]] = []
        for candidate in candidates:
            match = match_texts(
                candidate["resume_text"],
                f"{job['title']}\n{job['company']}\n{job['description']}",
                json.loads(job["required_skills"] or "[]"),
            )
            db.execute(
                "UPDATE candidates SET match_score=?,match_data=?,"
                "review_status=CASE WHEN shortlisted=1 THEN review_status ELSE 'Analyzed' END "
                "WHERE id=? AND user_id=?",
                (match["score"], json.dumps(match), candidate["id"], user["id"]),
            )
            ranked.append({"id": candidate["id"], "name": candidate["name"], "email": candidate["email"], **match, "shortlisted": bool(candidate["shortlisted"])})
        ranked.sort(key=lambda item: item["score"], reverse=True)
        return {"job": {"id": job["id"], "title": job["title"], "company": job["company"]}, "candidates": ranked}


@app.post("/api/jobs/{job_id}/candidates/upload")
async def upload_candidates(
    job_id: int,
    file: UploadFile = File(...),
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    content = await file.read(MAX_UPLOAD_BYTES * 5 + 1)
    if len(content) > MAX_UPLOAD_BYTES * 5:
        raise HTTPException(status_code=413, detail="CSV uploads must be 40 MB or smaller.")
    with connect() as db:
        job = db.execute("SELECT id FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"])).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        existing_candidates = db.execute(
            "SELECT email,resume_text FROM candidates WHERE job_id=? AND user_id=?",
            (job_id, user["id"]),
        ).fetchall()
    try:
        dataframe = pd.read_csv(io.BytesIO(content)).fillna("")
    except (pd.errors.ParserError, UnicodeDecodeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=f"Could not read the CSV: {exc}") from exc
    if dataframe.empty:
        raise HTTPException(status_code=422, detail="CSV has no candidate rows.")
    dataframe.columns = [re.sub(r"[^a-z0-9]+", "_", str(column).casefold()).strip("_") for column in dataframe.columns]
    rows = dataframe.to_dict(orient="records")
    valid: list[tuple[str, str, str]] = []
    invalid: list[dict[str, Any]] = []
    name_keys = {"name", "candidate", "candidate_name", "full_name", "fullname"}
    email_keys = {"email", "email_address", "candidate_email"}
    resume_keys = {"resume", "resume_text", "cv", "profile", "summary"}
    supporting_keys = {"skills", "education", "experience", "projects", "certifications", "work_experience"}
    seen_emails = {row["email"].strip().casefold() for row in existing_candidates if row["email"].strip()}
    seen_resumes = {
        re.sub(r"\s+", " ", row["resume_text"]).strip().casefold()
        for row in existing_candidates
    }
    for index, row in enumerate(rows, start=2):
        values = {str(key).casefold(): str(value).strip() for key, value in row.items()}
        name = next((values[key] for key in name_keys if values.get(key)), f"Candidate row {index}")
        email = next((values[key] for key in email_keys if values.get(key)), "")
        resume_text = next((values[key] for key in resume_keys if values.get(key)), "")
        if not resume_text:
            resume_text = "\n".join(f"{key}: {values[key]}" for key in supporting_keys if values.get(key))
        if len(resume_text.strip()) < 30:
            invalid.append({"row": index, "name": name, "reason": "Resume text or skills/experience fields need at least 30 characters."})
            continue
        email_key = email.strip().casefold()
        resume_key = re.sub(r"\s+", " ", resume_text).strip().casefold()
        if (email_key and email_key in seen_emails) or resume_key in seen_resumes:
            invalid.append({"row": index, "name": name, "reason": "Duplicate email or resume text in this upload or existing role pool."})
            continue
        if email_key:
            seen_emails.add(email_key)
        seen_resumes.add(resume_key)
        valid.append((name[:120], email[:200], resume_text[:50_000]))
    if valid:
        with connect() as db:
            db.executemany(
                "INSERT INTO candidates(user_id,job_id,name,email,resume_text,created_at) VALUES(?,?,?,?,?,?)",
                [(user["id"], job_id, name, email, text, now_iso()) for name, email, text in valid],
            )
    return {"validCount": len(valid), "invalidCount": len(invalid), "invalidRows": invalid[:100], "candidateCount": len(rows)}


def _candidate_csv_rows(content: bytes | None) -> tuple[list[dict[str, str]], dict[str, dict[str, str]]]:
    if not content:
        return [], {}
    try:
        frame = pd.read_csv(io.BytesIO(content), dtype=str).fillna("")
    except (pd.errors.ParserError, UnicodeDecodeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=f"Could not read the candidate details CSV: {exc}") from exc
    frame.columns = [
        re.sub(r"[^a-z0-9]+", "_", str(column).casefold()).strip("_")
        for column in frame.columns
    ]
    rows = [
        {str(key): str(value).strip() for key, value in row.items()}
        for row in frame.to_dict(orient="records")
    ]
    filename_keys = ("filename", "resume_filename", "file_name", "resume_file")
    by_filename = {
        Path(row[key]).name.casefold(): row
        for row in rows
        for key in filename_keys
        if row.get(key)
    }
    return rows, by_filename


def _zip_resume_entries(filename: str, content: bytes) -> tuple[list[tuple[str, bytes]], list[dict[str, str]]]:
    extracted: list[tuple[str, bytes]] = []
    issues: list[dict[str, str]] = []
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except (zipfile.BadZipFile, OSError):
        return [], [{"filename": filename, "status": "failed", "error": "This ZIP archive is invalid or corrupted."}]

    with archive:
        entries = [item for item in archive.infolist() if not item.is_dir()]
        if len(entries) > MAX_BATCH_FILES:
            return [], [{"filename": filename, "status": "failed", "error": f"ZIP contains more than {MAX_BATCH_FILES} files."}]
        total_expanded = sum(item.file_size for item in entries)
        if total_expanded > MAX_ARCHIVE_BYTES:
            return [], [{"filename": filename, "status": "failed", "error": "ZIP expands beyond the 80 MB safety limit."}]
        for item in entries:
            posix_path = PurePosixPath(item.filename)
            windows_path = PureWindowsPath(item.filename)
            if (
                posix_path.is_absolute()
                or windows_path.is_absolute()
                or windows_path.drive
                or ".." in posix_path.parts
                or ".." in windows_path.parts
            ):
                issues.append({"filename": Path(item.filename).name or item.filename, "status": "failed", "error": "Unsafe ZIP path was rejected."})
                continue
            safe_name = posix_path.name
            mode = (item.external_attr >> 16) & 0xFFFF
            if stat.S_ISLNK(mode):
                issues.append({"filename": safe_name, "status": "failed", "error": "ZIP symbolic links are not accepted."})
                continue
            if item.flag_bits & 0x1:
                issues.append({"filename": safe_name, "status": "failed", "error": "Encrypted ZIP entries are not supported."})
                continue
            if item.file_size > MAX_UPLOAD_BYTES:
                issues.append({"filename": safe_name, "status": "failed", "error": "Resume exceeds the 8 MB per-file limit."})
                continue
            if item.compress_size and item.file_size / item.compress_size > 1000:
                issues.append({"filename": safe_name, "status": "failed", "error": "ZIP entry compression ratio exceeds the safety limit."})
                continue
            if Path(safe_name).suffix.casefold() not in {".pdf", ".docx"}:
                issues.append({"filename": safe_name, "status": "failed", "error": "ZIP entries must be PDF or DOCX resumes."})
                continue
            try:
                extracted.append((safe_name, archive.read(item)))
            except (OSError, RuntimeError, zipfile.BadZipFile) as exc:
                logger.warning("Could not read ZIP resume entry %s: %s", safe_name, exc)
                issues.append({"filename": safe_name, "status": "failed", "error": "Could not read this ZIP entry."})
    return extracted, issues


@app.post("/api/jobs/{job_id}/candidates/bulk-upload")
def bulk_upload_candidates(
    job_id: int,
    files: list[UploadFile] = File(...),
    candidate_csv: UploadFile | None = File(default=None),
    file_index: int = Form(default=0, ge=0),
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    if len(files) > MAX_BATCH_FILES:
        raise HTTPException(status_code=413, detail=f"Upload no more than {MAX_BATCH_FILES} files at once.")
    total_bytes = 0
    uploads: list[tuple[str, bytes]] = []
    for uploaded in files:
        name = Path(uploaded.filename or "resume").name[:255]
        content = uploaded.file.read(MAX_BATCH_BYTES + 1)
        total_bytes += len(content)
        if total_bytes > MAX_BATCH_BYTES:
            raise HTTPException(status_code=413, detail="A batch must be 40 MB or smaller.")
        uploads.append((name, content))
    csv_content = candidate_csv.file.read(8 * 1024 * 1024 + 1) if candidate_csv else None
    if csv_content and len(csv_content) > 8 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Candidate details CSV must be 8 MB or smaller.")
    if csv_content:
        total_bytes += len(csv_content)
        if total_bytes > MAX_BATCH_BYTES:
            raise HTTPException(status_code=413, detail="Resume files and candidate details CSV must total 40 MB or less.")
    detail_rows, detail_by_filename = _candidate_csv_rows(csv_content)

    with connect() as db:
        job = db.execute(
            "SELECT id,title,company,description,required_skills FROM jobs WHERE id=? AND user_id=?",
            (job_id, user["id"]),
        ).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        existing = db.execute(
            "SELECT email,resume_text FROM candidates WHERE job_id=? AND user_id=?",
            (job_id, user["id"]),
        ).fetchall()
    seen_emails = {row["email"].strip().casefold() for row in existing if row["email"].strip()}
    seen_texts = {re.sub(r"\s+", " ", row["resume_text"]).strip().casefold() for row in existing}
    required_skills = json.loads(job["required_skills"] or "[]")
    role_text = f"{job['title']}\n{job['company']}\n{job['description']}"
    results: list[dict[str, Any]] = []

    resume_index = 0
    for upload_index, (upload_name, upload_content) in enumerate(uploads):
        if len(upload_content) > MAX_UPLOAD_BYTES and Path(upload_name).suffix.casefold() != ".zip":
            results.append({"filename": upload_name, "status": "failed", "error": "Resume exceeds the 8 MB per-file limit."})
            continue
        suffix = Path(upload_name).suffix.casefold()
        if suffix == ".zip":
            entries, zip_issues = _zip_resume_entries(upload_name, upload_content)
            results.extend(zip_issues)
        elif suffix in {".pdf", ".docx"}:
            entries = [(upload_name, upload_content)]
        else:
            entries = []
            results.append({"filename": upload_name, "status": "failed", "error": "Unsupported file. Upload PDF, DOCX, or ZIP."})

        for entry_name, entry_content in entries:
            current_resume_index = file_index + resume_index
            resume_index += 1
            if len(entry_content) > MAX_UPLOAD_BYTES:
                results.append({"filename": entry_name, "status": "failed", "error": "Resume exceeds the 8 MB per-file limit."})
                continue
            try:
                preview = extract_document(entry_name, entry_content)
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, str) else "Resume extraction failed."
                results.append({"filename": entry_name, "status": "failed", "error": detail})
                continue
            normalized_text = preview["text"]
            matching_csv_row = detail_by_filename.get(Path(entry_name).name.casefold())
            if matching_csv_row is None and current_resume_index < len(detail_rows):
                matching_csv_row = detail_rows[current_resume_index]
            row = matching_csv_row or {}
            name = next((row[key] for key in ("name", "candidate", "candidate_name", "full_name") if row.get(key)), "")
            email = next((row[key] for key in ("email", "email_address", "candidate_email") if row.get(key)), "")
            phone = next((row[key] for key in ("phone", "phone_number", "telephone") if row.get(key)), "")
            profile = extract_candidate_profile(normalized_text, {"name": name, "email": email, "phone": phone})
            email_key = profile["email"].strip().casefold()
            text_key = re.sub(r"\s+", " ", normalized_text).strip().casefold()
            if (email_key and email_key in seen_emails) or text_key in seen_texts:
                results.append({"filename": entry_name, "status": "duplicate", "error": "Duplicate email or resume text in this role pool."})
                continue
            match = match_texts(normalized_text, role_text, required_skills)
            profile.update({
                "filename": entry_name,
                "fileType": preview["fileType"],
                "pageCount": preview["pageCount"],
                "extractionStatus": preview["extractionStatus"],
                "qualityWarning": preview["qualityWarning"],
            })
            try:
                with connect() as db:
                    cursor = db.execute(
                        "INSERT INTO candidates(user_id,job_id,name,email,resume_text,match_score,match_data,review_status,resume_filename,resume_content,profile_data,created_at) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                        (
                            user["id"], job_id, profile["name"], profile["email"], normalized_text,
                            match["score"], json.dumps(match), "Analyzed", entry_name, entry_content,
                            json.dumps(profile), now_iso(),
                        ),
                    )
                candidate_id = cursor.lastrowid
            except (sqlite3.Error, psycopg.Error, ValueError):
                logger.exception("Could not save uploaded resume %s for recruiter %s", entry_name, user["id"])
                results.append({"filename": entry_name, "status": "failed", "error": "Could not save this resume. Retry the file."})
                continue
            if email_key:
                seen_emails.add(email_key)
            seen_texts.add(text_key)
            results.append({
                "id": candidate_id,
                "filename": entry_name,
                "status": "success",
                "name": profile["name"],
                "email": profile["email"],
                "score": match["score"],
                "skillMatchPercent": match["skillMatchPercent"],
                "skillsPresent": match["skillsPresent"],
                "skillsMissing": match["skillsMissing"],
                "reviewStatus": "Analyzed",
                "qualityWarning": preview["qualityWarning"],
            })

    success_count = sum(item["status"] == "success" for item in results)
    failed_count = sum(item["status"] == "failed" for item in results)
    duplicate_count = sum(item["status"] == "duplicate" for item in results)
    return {
        "results": results,
        "successCount": success_count,
        "failedCount": failed_count,
        "duplicateCount": duplicate_count,
        "fileIndex": file_index,
        "note": "Local resume screening is decision support only; review each resume before making hiring decisions.",
    }


@app.get("/api/jobs/{job_id}/candidates")
def list_candidates(
    job_id: int,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> list[dict[str, Any]]:
    with connect() as db:
        job = db.execute("SELECT id FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"])).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        rows = db.execute(
            "SELECT id,name,email,resume_text,match_score,match_data,shortlisted,shortlist_source,review_status,resume_filename,profile_data,created_at "
            "FROM candidates WHERE job_id=? AND user_id=? ORDER BY match_score DESC,created_at DESC",
            (job_id, user["id"]),
        ).fetchall()
    return [{
        "id": row["id"], "name": row["name"], "email": row["email"], "resumeText": row["resume_text"],
        "score": row["match_score"], "match": json.loads(row["match_data"]) if row["match_data"] else None,
        "shortlisted": bool(row["shortlisted"]), "shortlistSource": row["shortlist_source"],
        "reviewStatus": row["review_status"], "resumeFilename": row["resume_filename"],
        "profile": json.loads(row["profile_data"] or "{}"), "createdAt": row["created_at"],
    } for row in rows]


@app.get("/api/candidates/{candidate_id}/resume")
def download_candidate_resume(
    candidate_id: int,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> Response:
    with connect() as db:
        row = db.execute(
            "SELECT resume_filename,resume_content FROM candidates WHERE id=? AND user_id=?",
            (candidate_id, user["id"]),
        ).fetchone()
    if not row or not row["resume_content"]:
        raise HTTPException(status_code=404, detail="Original resume is not available for this candidate.")
    filename = Path(row["resume_filename"] or "resume").name
    media_type = "application/pdf" if filename.casefold().endswith(".pdf") else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    return Response(
        content=bytes(row["resume_content"]),
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )


@app.patch("/api/candidates/{candidate_id}/profile")
def update_candidate_profile(
    candidate_id: int,
    payload: CandidateProfileRequest,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    email = payload.email.strip().casefold()
    if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(status_code=422, detail="Enter a valid candidate email address.")
    with connect() as db:
        row = db.execute(
            "SELECT profile_data FROM candidates WHERE id=? AND user_id=?",
            (candidate_id, user["id"]),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Candidate not found.")
        profile = json.loads(row["profile_data"] or "{}")
        profile.update(payload.model_dump())
        db.execute(
            "UPDATE candidates SET name=?,email=?,profile_data=? WHERE id=? AND user_id=?",
            (payload.name.strip(), email, json.dumps(profile), candidate_id, user["id"]),
        )
    return {"id": candidate_id, "profile": profile}


@app.patch("/api/candidates/{candidate_id}/shortlist")
def set_shortlist(
    candidate_id: int,
    payload: ShortlistRequest,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, bool]:
    with connect() as db:
        cursor = db.execute(
            "UPDATE candidates SET shortlisted=?,shortlist_source=?,review_status=? WHERE id=? AND user_id=?",
            (
                int(payload.shortlisted),
                "manual" if payload.shortlisted else "",
                "Manually shortlisted" if payload.shortlisted else "Reviewed",
                candidate_id,
                user["id"],
            ),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Candidate not found.")
    return {"shortlisted": payload.shortlisted}


@app.delete("/api/candidates/{candidate_id}")
def delete_candidate(
    candidate_id: int,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, bool]:
    with connect() as db:
        cursor = db.execute(
            "DELETE FROM candidates WHERE id=? AND user_id=?",
            (candidate_id, user["id"]),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Candidate not found.")
    return {"ok": True}


@app.post("/api/jobs/{job_id}/shortlist")
def ai_shortlist_candidates(
    job_id: int,
    payload: AIShortlistRequest,
    user: dict[str, Any] = Depends(require_role("recruiter")),
) -> dict[str, Any]:
    with connect() as db:
        job = db.execute("SELECT id FROM jobs WHERE id=? AND user_id=?", (job_id, user["id"])).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        rows = db.execute(
            "SELECT id FROM candidates WHERE job_id=? AND user_id=? AND match_score IS NOT NULL "
            "ORDER BY match_score DESC,created_at ASC,id ASC",
            (job_id, user["id"]),
        ).fetchall()
        selected_ids = {row["id"] for row in rows[:payload.limit]}
        for row in rows:
            selected = row["id"] in selected_ids
            db.execute(
                "UPDATE candidates SET shortlisted=?,shortlist_source=?,review_status=? WHERE id=? AND user_id=?",
                (
                    int(selected),
                    "ai" if selected else "",
                    "AI shortlisted" if selected else "Analyzed",
                    row["id"],
                    user["id"],
                ),
            )
    return {"shortlistedCount": len(selected_ids), "candidateCount": len(rows)}


@app.get("/api/recruiter/dashboard")
def recruiter_dashboard(user: dict[str, Any] = Depends(require_role("recruiter"))) -> dict[str, Any]:
    with connect() as db:
        jobs = db.execute("SELECT id,title,company,created_at FROM jobs WHERE user_id=? ORDER BY created_at DESC", (user["id"],)).fetchall()
        counts = db.execute(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN match_score IS NOT NULL THEN 1 ELSE 0 END) AS analyzed, "
            "SUM(shortlisted) AS shortlisted, AVG(match_score) AS average FROM candidates WHERE user_id=?",
            (user["id"],),
        ).fetchone()
    return {
        "openRoles": len(jobs),
        "totalCandidates": counts["total"] or 0,
        "analyzed": counts["analyzed"] or 0,
        "shortlisted": counts["shortlisted"] or 0,
        "averageMatch": round(counts["average"] or 0),
        "jobs": [row_to_dict(row) for row in jobs],
    }


@app.post("/api/match")
def match_resume_to_job(payload: MatchRequest, user: dict[str, Any] = Depends(require_role("candidate"))) -> dict[str, Any]:
    with connect() as db:
        resume = db.execute("SELECT * FROM resumes WHERE id=? AND user_id=?", (payload.resume_id, user["id"])).fetchone()
        job = db.execute("SELECT * FROM jobs WHERE id=?", (payload.job_id,)).fetchone()
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found.")
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    result = match_texts(resume["text"], job["description"])
    result["job"] = {"id": job["id"], "title": job["title"], "company": job["company"]}
    with connect() as db:
        db.execute(
            "INSERT INTO analyses(user_id,resume_id,kind,payload,created_at) VALUES(?,?,?,?,?)",
            (user["id"], resume["id"], "match", json.dumps(result), now_iso()),
        )
    return result


@app.post("/api/match/custom")
def match_resume_to_custom_role(
    payload: CandidateTargetMatchRequest,
    user: dict[str, Any] = Depends(require_role("candidate")),
) -> dict[str, Any]:
    with connect() as db:
        resume = db.execute(
            "SELECT id,text FROM resumes WHERE id=? AND user_id=?",
            (payload.resume_id, user["id"]),
        ).fetchone()
    if not resume:
        raise HTTPException(status_code=404, detail="Resume not found.")

    role_text = f"{payload.job_title}\n{payload.company}\n{payload.job_description}"
    result = match_texts(
        resume["text"],
        role_text,
        payload.required_skills,
        payload.preferred_skills,
    )
    result["job"] = {"title": payload.job_title, "company": payload.company}
    result["scoringMethod"] = {
        "baseline": "TF-IDF cosine similarity and detected skills overlap",
        "model": "Optional locally trained regressor; absent model falls back to baseline",
        "decisionNotice": "The score is a text-alignment signal, not a hiring probability.",
    }
    with connect() as db:
        db.execute(
            "INSERT INTO analyses(user_id,resume_id,kind,payload,created_at) VALUES(?,?,?,?,?)",
            (user["id"], resume["id"], "match", json.dumps(result), now_iso()),
        )
    return result


@app.get("/api/roadmap")
def roadmap(skills: str, user: dict[str, Any] = Depends(require_role("candidate"))) -> dict[str, Any]:
    requested = [item.strip() for item in skills.split(",") if item.strip()][:12]
    items = []
    for skill in requested:
        resources = ROADMAPS.get(skill, [f"Search for an introductory {skill} course from a reputable learning provider.", f"Build a small project that demonstrates {skill}."])
        items.append({"skill": skill, "priority": "high" if len(items) < 3 else "medium", "resources": resources, "milestone": f"Complete a small portfolio artifact demonstrating {skill}."})
    return {"steps": items}
