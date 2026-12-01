# TalentSync AI

**Where Talent Meets Opportunity.**

TalentSync AI is a local-first resume and hiring workspace. Resume parsing, scoring, job comparison, and recruiter screening run through a Python API and local NLP/vectorization. The application does not require an external AI API key or send resume content to an AI provider.

## Requirements

- Node.js 20+
- Python 3.10+

## Run locally

From this directory:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm install
npm run dev
```
```

Open [http://localhost:3000](http://localhost:3000). The FastAPI service runs at [http://127.0.0.1:8000](http://127.0.0.1:8000), with interactive API docs at `/docs`.

The app uses spaCy's built-in English tokenizer and scikit-learn TF-IDF by default. To enable richer local entity recognition, download the optional English model after installing dependencies:

```powershell
python -m spacy download en_core_web_sm
```
```
No external model service is called. No API key is needed.
```
### Resume extraction and OCR

PDF extraction uses PyMuPDF on every page and preserves line breaks. DOCX extraction includes paragraphs, tables, headers, and footers. Uploaded text is shown in a preview before the app saves or analyzes it; short resumes are allowed, while empty/unreadable files are rejected with a specific explanation.

For scanned/image-based PDFs, install the local Tesseract OCR application with its English language data and ensure the `tesseract` executable is on `PATH`. On Windows, install Tesseract OCR (for example, into `C:\Program Files\Tesseract-OCR`) and restart the backend. OCR runs locally and requires no API key. If it is not installed, TalentSync explains how to add it or suggests uploading a text-based PDF instead.

### Recruiter bulk resume intake

Sign in or create a recruiter account, create a role, then open **Candidates & resumes**. Select multiple PDF/DOCX files or ZIP archives containing PDF/DOCX files. Each resume is extracted and scored independently; unreadable or duplicate files are reported without stopping the rest of the batch. The browser uploads at most two files concurrently and offers per-file retry.

An optional CSV can provide `name`, `email`, `phone`, and `filename` values. Include `filename` to map details reliably, especially for ZIP entries; otherwise CSV rows follow upload order. Upload limits are 8 MB per resume, 40 MB per request, 100 files per request, and 80 MB expanded ZIP contents. ZIP members are processed in memory rather than extracted to disk; unsafe paths, symlinks, encrypted members, excessive compression ratios, and unsupported extensions are rejected.

Use the required-skills field to define the role's skill coverage. Review the extracted candidate details and full resume text, download original files, search/filter/sort results, export results or errors, and choose an AI shortlist size. Search and filter selections are applied only after clicking **Apply filters**; analysis starts only after clicking an **Analyze** action. AI shortlist labels are suggestions for human review, not automated hiring decisions. Original files and candidate records are owner-scoped in the configured database.

Candidate accounts can delete saved resumes and match-history results from the dashboard or resume workspace. Recruiters can delete individual candidate records or saved roles from their dashboard; deleting a role also deletes its associated candidate records. Delete actions ask for confirmation and are restricted to the owning account.

```## PostgreSQL

SQLite is the default so a new local checkout can start immediately. PostgreSQL is enabled when `TALENTSYNC_DB_PASSWORD` is set in the process environment or in a local `.env` file:

1. Create a PostgreSQL database named `talentsync` (or configure `TALENTSYNC_DB_NAME`).
2. Copy `.env.example` to `.env`.
3. Set `TALENTSYNC_DB_PASSWORD` locally. Do not commit `.env`; it is ignored by Git.
4. Run `npm run dev`. The backend creates its tables at startup.

The starter uses one database with candidate/recruiter records isolated by authenticated account, role checks, and owner-scoped queries. It does not create separate databases per role.

## Deploy frontend and backend

The development proxy in Vite only runs locally. For production, either serve the frontend and API on one origin with a reverse proxy for `/api`, or configure the frontend to call the separately hosted API:

- Set `VITE_API_BASE_URL` in the frontend **build** environment to the backend origin, for example `https://your-api.example.com` (do not append `/api`). Leave it unset when `/api` is reverse-proxied on the same origin.
- Set `TALENTSYNC_CORS_ORIGINS` in the backend environment to the exact comma-separated frontend origins, for example `https://your-app.example.com,https://www.your-app.example.com`. Do not include paths or a trailing slash.
- Configure a persistent PostgreSQL database for the backend. Most platforms provide `DATABASE_URL`; TalentSync uses it automatically. Alternatively, set the `TALENTSYNC_DB_*` variables. Do not rely on the default SQLite file on an ephemeral deployment filesystem: users, passwords, and sessions would be lost when the service restarts or redeploys.
- Install Python dependencies from `requirements.txt` and start the API with `python -m uvicorn backend.main:app --host 0.0.0.0 --port $PORT` (use the platform's port variable syntax where needed). Build the frontend with `npm run build` and publish `dist`.
- Set backend secrets only in the hosting provider's environment settings. Never commit database credentials or `.env`.

The frontend stores its bearer token in browser local storage and sends it in the `Authorization` header. Registration and login both depend on the API being reachable and the backend using the same persistent database across deploys. After setting deployment environment variables, rebuild/redeploy the frontend and restart/redeploy the backend.
```

## What is included

- Public candidate resume-analysis and job-matching workflows, plus recruiter CSV screening without requiring applicant accounts.
- Recruiter bulk resume intake for multiple PDF/DOCX files and ZIP archives, with optional CSV details mapped by filename or upload order.
- Recruiter candidate ranking includes an explicit analyze action, staged search/filter controls that require **Apply filters**, and score ordering.
- Per-resume extraction and scoring status, retryable failures, duplicate detection, candidate detail editing, original-resume downloads, and private recruiter-scoped records.
- AI shortlist suggestions based on a recruiter-selected top-N limit, alongside manual shortlisting and CSV exports. Shortlisting is a review aid, not an automated hiring decision.
- Light and dark themes that follow the system preference initially and remember the recruiter's or candidate's chosen mode in the browser.
- A searchable gallery of 20 editable resume layouts with section editing, ordering, visibility, color/type controls, preview, and PDF export.
- Candidate and recruiter accounts with password hashing and local session tokens.
- Signed-in candidates can compare a saved resume with a manually entered target job description; the result is saved to match history, and its missing skills can generate a learning roadmap.
- PDF, DOCX, TXT, and Markdown resume text extraction.
- Resume section, skill, contact, action-language, and measurable-evidence checks.
- Explainable weighted profile-readiness rubric with score breakdown.
- Editable saved resumes and PDF export.
- Owner-scoped deletion controls for saved resumes, candidate match history, recruiter candidates, and roles.
- Blank resume outlines that do not invent candidate experience.
- Job descriptions and TF-IDF cosine-similarity matching.
- Skill overlap/gap reporting and a locally generated learning roadmap.
- Recruiter role creation, CSV candidate import, validation, ranking, shortlist, comparison, and export.
- Role-scoped records in PostgreSQL when configured, otherwise SQLite at `data/talentsync_local.sqlite`.
```
## Optional local model training

The application works without training a model: TF-IDF cosine similarity and detected-skill overlap are the default, clearly labeled baseline. A reproducible local training pipeline is included for development and evaluation:

```powershell
python -m ml.training.prepare_dataset
python -m ml.training.train_model
```
```
This generates `data/synthetic_matching_development.csv`, a model at `ml/models/synthetic_relevance_model.joblib`, and an evaluation report at `ml/evaluation/synthetic_model_report.json`. All training labels are generated from a toy formula. Reported metrics only measure how well the regressor reproduces those synthetic labels; they are not evidence of real-world job relevance, candidate quality, or hiring outcomes. Do not use the resulting model for automated hiring decisions. The app explicitly identifies this model as synthetic-only when it is present.

## Data and score limitations

The resume score is a writing-feedback rubric, not a validated ATS score or hiring prediction. Job-match scores combine TF-IDF text similarity with overlap against a built-in skill vocabulary. A missing skill means it was not detected in the submitted text; it does not prove that the candidate lacks the skill. Recruiter ranking is decision support only and must not automatically reject candidates.

The guest workflows calculate results from the resume/job text or applicant CSV submitted for that request and do not persist guest uploads. The resume editor stores unauthenticated drafts in that browser's local storage; authenticated resumes and recruiter-uploaded original files are stored in the configured local database and scoped to their owner.

Accounts, resumes, jobs, candidate records, and sessions stay in the configured local database. This starter is intended for local/student use, not multi-tenant production deployment. Before deploying publicly, add HTTPS, CSRF protections, secure cookie-based sessions, rate limits, file malware scanning, retention controls, and production database operations.

## Tests

```powershell
python -m pip install pytest httpx
python -m pytest
npm run build
```
