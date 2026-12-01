
# TalentSync AI

### Where Talent Meets Opportunity

TalentSync AI is an intelligent, locally powered resume analysis and recruitment platform designed to help job seekers understand their suitability for job roles and help recruiters efficiently screen and rank candidates.

The platform combines resume parsing, skill analysis, job matching, resume customization and bulk candidate screening into a unified workspace powered by locally implemented NLP and machine learning techniques.

> **No external AI API keys required.**

---

## Overview

TalentSync AI provides two independent workflows:

- **Candidate Workspace** — Analyze resumes against job descriptions, identify skill gaps, improve resumes and create customized resumes using editable templates.
- **Recruiter Workspace** — Upload multiple candidate resumes, analyze them against job requirements, score candidates and generate ranked shortlists.

The application is designed to perform its core analysis locally without depending on external AI API services.

---

## Key Features

### Candidate Workspace

- Upload resumes in PDF, DOCX, TXT and Markdown formats.
- Extract resume text using local document-processing tools.
- Support OCR fallback for scanned PDFs when configured.
- Analyze resumes against specific job descriptions.
- Calculate skill-match scores.
- Identify strengths and missing skills.
- Generate skill-gap insights and improvement suggestions.
- Explore multiple resume templates.
- Edit resume content and customize layouts.
- Preview and export customized resumes.

### Recruiter Workspace

- Upload multiple candidate resumes in bulk.
- Support PDF and DOCX resumes.
- Upload ZIP archives containing resumes.
- Import candidate information using CSV.
- Enter job descriptions and hiring requirements.
- Automatically extract candidate information and skills.
- Analyze candidate-job relevance.
- Assign matching scores and rank candidates.
- Identify relevant skills and missing skills.
- View candidate details and analysis.
- Shortlist candidates based on ranking.
- Export screening results.

### Resume Intelligence

- Resume text extraction.
- Skill extraction and matching.
- Job description analysis.
- Resume-to-job comparison.
- Candidate ranking.
- Explainable scoring.
- Local NLP and machine learning-based analysis.

---

## How TalentSync AI Works

### Candidate workflow

1. Upload or enter resume content.
2. Enter the job title and job description.
3. The system extracts and processes resume content.
4. Skills and relevant information are identified.
5. Resume content is compared against the job requirements.
6. A match score and analysis are generated.
7. Skill gaps and improvement suggestions are displayed.
8. The candidate can edit and customize their resume.

### Recruiter workflow

1. Enter the job role and job description.
2. Upload multiple resumes or a candidate CSV.
3. The system extracts candidate information.
4. Skills, projects and relevant experience are analyzed.
5. Candidate profiles are compared against the job requirements.
6. Candidates are scored and ranked.
7. Recruiters review the results and shortlist candidates.

---

## Machine Learning Approach

TalentSync AI uses locally implemented NLP and machine learning techniques for resume analysis and candidate-job matching.

The analysis focuses on information such as:

- Required skills.
- Relevant skills.
- Skill coverage.
- Resume content.
- Job-description relevance.
- Candidate projects and experience.

The system includes a reproducible local model training and evaluation workflow.

No external AI API is required for its core analysis functionality.

---

## Tech Stack

| Category | Technologies |
|---|---|
| Frontend | React, Vite |
| Backend | Python, FastAPI |
| Machine Learning | Python, Scikit-learn |
| NLP & Text Processing | Local NLP and text-processing techniques |
| Resume Processing | PyMuPDF, python-docx |
| OCR | Tesseract OCR (when configured) |
| Data Visualization | Matplotlib |
| Database | SQLite / PostgreSQL |
| Version Control | Git, GitHub |

---

## Project Structure

```text
TalentSyncAI/
│
├── frontend/
│   ├── src/
│   ├── public/
│   └── package.json
│
├── backend/
│   ├── main.py
│   ├── requirements.txt
│   ├── services/
│   └── ...
│
├── README.md
└── ...
```

<sub>Adjust the directory tree to match the exact structure of the repository.</sub>

---

## Run Locally

### Prerequisites

- Python 3.10+
- Node.js
- npm

### 1. Clone the repository

```bash
git clone https://github.com/AkshithaaValluru/TalentsyncAi.git
```

```bash
cd TalentsyncAi
```

### 2. Start the backend

Navigate to the backend directory:

```bash
cd backend
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Start the backend server:

```bash
uvicorn main:app --reload
```

The backend will typically run at:

```text
http://localhost:8000
```

### 3. Start the frontend

Open another terminal.

Navigate to the frontend directory:

```bash
cd frontend
```

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

Open the frontend URL provided by Vite, typically:

```text
http://localhost:5173
```

---

## Database Configuration

TalentSync AI supports database configuration through environment variables.

For PostgreSQL deployments, configure the database connection using:

```env
DATABASE_URL=your_database_connection_string
```

Keep database credentials private.

Do not commit environment files containing credentials to GitHub.

---

## Model Training

TalentSync AI includes a local machine learning training and evaluation workflow.

The training workflow can be executed locally using the project's training scripts and datasets.

Example:

```bash
python -m your_training_module
```

Replace the command with the actual training script available in the repository.

The project aims to provide reproducible local training and evaluation without requiring an external AI API.

---

## Limitations

- Resume extraction quality depends on document formatting and readability.
- OCR performance depends on scanned document quality and OCR configuration.
- Match scores are estimates based on the implemented matching methodology.
- A high match score does not guarantee job suitability.
- Candidate screening should be used as decision support, not as a replacement for human evaluation.
- Results depend on the information provided in resumes and job descriptions.

---

## Future Improvements

- Public deployment.
- Improved NLP-based skill extraction.
- Expanded resume template library.
- Advanced candidate comparison.
- More robust resume parsing.
- Enhanced skill-gap recommendations.
- Improved analytics and visualization.
- Secure recruiter authentication and candidate management.

---

## Project Purpose

TalentSync AI was developed to explore how locally implemented AI, NLP and machine learning techniques can improve resume analysis, job matching and recruitment workflows.

The project focuses on making resume analysis more accessible to job seekers while helping recruiters organize and evaluate applicant information more efficiently.

---

## Author

**Akshitha Valluru**

Computer Science Engineering | AI & Machine Learning

- GitHub: [AkshithaaValluru](https://github.com/AkshithaaValluru)
- LinkedIn: [Akshitha Valluru](https://www.linkedin.com/in/akshitha-valluru-977a64381/)

---

⭐ If you find this project interesting, feel free to explore the repository!
