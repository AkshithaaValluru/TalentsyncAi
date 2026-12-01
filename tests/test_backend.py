from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
import pymupdf
from fastapi.testclient import TestClient
from docx import Document

from backend import main


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(main, "USE_POSTGRES", False)
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "test.sqlite")
    main.initialize_db()
    with TestClient(main.app) as test_client:
        yield test_client


def register(client: TestClient, role: str, email: str) -> str:
    response = client.post(
        "/api/auth/register",
        json={"name": "Test Account", "email": email, "password": "secure-test-password", "role": role},
    )
    assert response.status_code == 200
    return response.json()["token"]


def test_authentication_register_login_and_session_round_trip(client: TestClient):
    registered = client.post(
        "/api/auth/register",
        json={
            "name": "Auth Candidate",
            "email": "auth@example.test",
            "password": "secure-test-password",
            "role": "candidate",
        },
    )
    assert registered.status_code == 200
    assert client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {registered.json()['token']}"},
    ).json()["email"] == "auth@example.test"

    login = client.post(
        "/api/auth/login",
        json={"email": "AUTH@example.test", "password": "secure-test-password"},
    )
    assert login.status_code == 200
    token = login.json()["token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    assert client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"}).json() == {"ok": True}
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_deployment_cors_origins_accept_multiple_frontend_origins():
    assert main.configured_cors_origins(
        " https://talentsync.example ,https://www.talentsync.example/ "
    ) == ["https://talentsync.example", "https://www.talentsync.example"]
    assert main.configured_cors_origins("") == [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]


def test_resume_analysis_is_derived_from_submitted_text():
    detailed = (
        "PROFESSIONAL SUMMARY\nPython developer\n\nSKILLS\nPython, SQL, React\n\n"
        "EXPERIENCE\n- Built a reporting tool that reduced processing time by 30%\n\n"
        "EDUCATION\nBSc Computer Science\n\nPROJECTS\nData dashboard project"
    )
    result = main.analyze_resume(detailed)
    shorter_result = main.analyze_resume("Python developer")

    assert result["score"] > shorter_result["score"]
    assert {"Python", "SQL", "React"}.issubset(result["skills"])
    assert result["metrics"]["quantifiedEvidence"] >= 1
    assert "not a validated ATS" in result["scoreExplanation"]


def test_job_match_reports_present_and_absent_skills():
    result = main.match_texts(
        "Python developer with SQL and pandas experience",
        "Python engineer with SQL, Docker, and AWS experience",
    )

    assert result["score"] > 0
    assert "Python" in result["skillsPresent"]
    assert "SQL" in result["skillsPresent"]
    assert "Docker" in result["skillsMissing"]
    assert "AWS" in result["skillsMissing"]


def test_pdf_and_docx_text_extraction():
    pdf = pymupdf.open()
    page = pdf.new_page()
    page.insert_text((72, 72), "Python developer with database project experience.")
    pdf_bytes = pdf.tobytes()
    pdf.close()

    docx = Document()
    docx.add_paragraph("React engineer with accessible product experience.")
    docx_stream = io.BytesIO()
    docx.save(docx_stream)

    assert "Python developer" in main.extract_text("resume.pdf", pdf_bytes)
    assert "React engineer" in main.extract_text("resume.docx", docx_stream.getvalue())


def test_candidate_and_recruiter_workflows_are_role_scoped(client: TestClient):
    candidate_token = register(client, "candidate", "candidate@example.test")
    client.headers["Authorization"] = f"Bearer {candidate_token}"
    resume = client.post(
        "/api/resumes",
        json={
            "name": "Engineer CV",
            "filename": "engineer.txt",
            "text": "Python developer with SQL experience and a data analysis project. "
            "EDUCATION: Computer Science. EXPERIENCE: Built a dashboard.",
        },
    )
    assert resume.status_code == 200
    assert client.get("/api/candidate/dashboard").status_code == 200
    assert client.post("/api/jobs", json={"title": "Engineer", "description": "Python and SQL role requirements"}).status_code == 403

    recruiter_token = register(client, "recruiter", "recruiter@example.test")
    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    job = client.post(
        "/api/jobs",
        json={
            "title": "Data Engineer",
            "company": "Example",
            "description": "Python and SQL role with data analysis and reporting responsibilities.",
        },
    )
    assert job.status_code == 200
    upload = client.post(
        f"/api/jobs/{job.json()['id']}/candidates/upload",
        files={
            "file": (
                "candidate-list.csv",
                b'name,email,resume_text\n'
                b'Jordan,jordan@example.test,"Python SQL developer with data analysis experience"\n'
                b'Jordan,jordan@example.test,"Python SQL developer with data analysis experience"\n'
                b'Invalid,invalid@example.test,short\n',
                "text/csv",
            )
        },
    )
    assert upload.status_code == 200
    assert upload.json()["validCount"] == 1
    assert upload.json()["invalidCount"] == 2

    screened = client.post(f"/api/jobs/{job.json()['id']}/screen")
    assert screened.status_code == 200
    assert len(screened.json()["candidates"]) == 1
    assert screened.json()["candidates"][0]["score"] > 0
    recruiter_dashboard = client.get("/api/recruiter/dashboard")
    assert recruiter_dashboard.status_code == 200
    assert recruiter_dashboard.json()["openRoles"] == 1
    assert recruiter_dashboard.json()["analyzed"] == 1
    candidate_records = client.get(f"/api/jobs/{job.json()['id']}/candidates")
    assert candidate_records.status_code == 200
    assert len(candidate_records.json()) == 1
    shortlist = client.post(f"/api/jobs/{job.json()['id']}/shortlist", json={"limit": 1})
    assert shortlist.status_code == 200
    assert shortlist.json()["shortlistedCount"] == 1
    assert client.get("/api/recruiter/dashboard").json()["shortlisted"] == 1


def test_saved_resume_and_recruiter_candidate_can_be_deleted_with_owner_checks(client: TestClient):
    candidate_token = register(client, "candidate", "delete-resume@example.test")
    client.headers["Authorization"] = f"Bearer {candidate_token}"
    resume = client.post(
        "/api/resumes",
        json={
            "name": "Delete me",
            "filename": "delete-me.txt",
            "text": "Python developer with SQL experience and a completed data platform project.",
        },
    )
    assert resume.status_code == 200
    resume_id = resume.json()["id"]

    other_candidate_token = register(client, "candidate", "resume-owner-check@example.test")
    client.headers["Authorization"] = f"Bearer {other_candidate_token}"
    assert client.delete(f"/api/resumes/{resume_id}").status_code == 404

    client.headers["Authorization"] = f"Bearer {candidate_token}"
    assert client.delete(f"/api/resumes/{resume_id}").json() == {"ok": True}
    assert client.get("/api/resumes").json() == []
    assert client.get("/api/candidate/dashboard").json()["resumeCount"] == 0

    recruiter_token = register(client, "recruiter", "delete-candidate@example.test")
    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    job = client.post(
        "/api/jobs",
        json={
            "title": "Engineer",
            "description": "Build software services using Python and SQL with operational support.",
        },
    )
    job_id = job.json()["id"]
    upload = client.post(
        f"/api/jobs/{job_id}/candidates/upload",
        files={
            "file": (
                "candidate.csv",
                b"name,email,resume_text\nJordan,jordan-delete@example.test,Python SQL software engineering experience",
                "text/csv",
            )
        },
    )
    assert upload.status_code == 200
    assert client.post(f"/api/jobs/{job_id}/screen").status_code == 200
    candidate = client.get(f"/api/jobs/{job_id}/candidates").json()[0]
    candidate_id = candidate["id"]

    other_recruiter_token = register(client, "recruiter", "candidate-owner-check@example.test")
    client.headers["Authorization"] = f"Bearer {other_recruiter_token}"
    assert client.delete(f"/api/candidates/{candidate_id}").status_code == 404

    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    assert client.delete(f"/api/candidates/{candidate_id}").json() == {"ok": True}
    assert client.get(f"/api/jobs/{job_id}/candidates").json() == []
    assert client.get("/api/recruiter/dashboard").json()["totalCandidates"] == 0


def test_saved_matches_and_recruiter_roles_can_be_deleted_with_owner_checks(client: TestClient):
    candidate_token = register(client, "candidate", "delete-match@example.test")
    recruiter_token = register(client, "recruiter", "delete-role@example.test")
    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    job = client.post(
        "/api/jobs",
        json={
            "title": "Data analyst",
            "description": "Analyze business datasets and communicate insights using Python and SQL.",
        },
    )
    assert job.status_code == 200
    job_id = job.json()["id"]
    uploaded = client.post(
        f"/api/jobs/{job_id}/candidates/upload",
        files={
            "file": (
                "candidate.csv",
                b"name,email,resume_text\nJordan,jordan-role@example.test,Data analyst using Python and SQL to analyze reports.",
                "text/csv",
            )
        },
    )
    assert uploaded.status_code == 200
    assert uploaded.json()["validCount"] == 1

    client.headers["Authorization"] = f"Bearer {candidate_token}"
    resume = client.post(
        "/api/resumes",
        json={
            "name": "Analyst resume",
            "filename": "analyst.txt",
            "text": "Data analyst using Python and SQL to analyze reports and explain business trends.",
        },
    )
    result = client.post(
        "/api/match",
        json={"resume_id": resume.json()["id"], "job_id": job_id},
    )
    assert result.status_code == 200
    match_id = client.get("/api/candidate/dashboard").json()["recentMatches"][0]["id"]

    other_candidate = register(client, "candidate", "other-match-owner@example.test")
    client.headers["Authorization"] = f"Bearer {other_candidate}"
    assert client.delete(f"/api/analyses/{match_id}").status_code == 404

    client.headers["Authorization"] = f"Bearer {candidate_token}"
    assert client.delete(f"/api/analyses/{match_id}").json() == {"ok": True}
    assert client.get("/api/candidate/dashboard").json()["recentMatches"] == []

    other_recruiter = register(client, "recruiter", "other-role-owner@example.test")
    client.headers["Authorization"] = f"Bearer {other_recruiter}"
    assert client.delete(f"/api/jobs/{job_id}").status_code == 404

    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    assert client.delete(f"/api/jobs/{job_id}").json() == {"ok": True}
    assert client.get("/api/jobs").json() == []
    assert client.get(f"/api/jobs/{job_id}/candidates").status_code == 404


def test_signed_in_candidate_can_match_resume_to_manual_role_and_build_roadmap(client: TestClient):
    token = register(client, "candidate", "manual-role@example.test")
    client.headers["Authorization"] = f"Bearer {token}"
    resume = client.post(
        "/api/resumes",
        json={
            "name": "Analyst CV",
            "filename": "analyst.txt",
            "text": "Data analyst with Python, SQL, and spreadsheet experience. Built reporting dashboards.",
        },
    )
    assert resume.status_code == 200, resume.text

    response = client.post(
        "/api/match/custom",
        json={
            "resume_id": resume.json()["id"],
            "job_title": "Business Intelligence Analyst",
            "company": "Example",
            "job_description": (
                "Build business intelligence dashboards, model data, and communicate insights. "
                "Required experience with Python, SQL, Tableau, and data visualization."
            ),
            "required_skills": ["Python", "SQL", "Tableau"],
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["job"]["title"] == "Business Intelligence Analyst"
    assert "Python" in result["skillsPresent"]
    assert "Tableau" in result["skillsMissing"]

    roadmap = client.get(
        "/api/roadmap",
        params={"skills": ",".join(result["skillsMissing"])},
    )
    assert roadmap.status_code == 200
    assert any(step["skill"] == "Tableau" for step in roadmap.json()["steps"])
    dashboard = client.get("/api/candidate/dashboard")
    assert dashboard.status_code == 200
    assert dashboard.json()["recentMatches"][0]["job"]["title"] == "Business Intelligence Analyst"


def test_candidate_custom_role_match_cannot_access_another_users_resume(client: TestClient):
    first_token = register(client, "candidate", "first-candidate@example.test")
    client.headers["Authorization"] = f"Bearer {first_token}"
    resume = client.post(
        "/api/resumes",
        json={"name": "Private CV", "filename": "private.txt", "text": "Python developer with SQL project experience."},
    )
    second_token = register(client, "candidate", "second-candidate@example.test")
    client.headers["Authorization"] = f"Bearer {second_token}"

    response = client.post(
        "/api/match/custom",
        json={
            "resume_id": resume.json()["id"],
            "job_title": "Data analyst",
            "job_description": "Use Python and SQL to analyze data and prepare reports.",
        },
    )

    assert response.status_code == 404


def test_guest_resume_upload_and_job_match_use_submitted_content(client: TestClient):
    resume_text = (
        "Jordan Rivera\njordan@example.test\n\nSUMMARY\nPython developer with SQL experience.\n"
        "PROJECTS\nBuilt a data dashboard using Python and pandas."
    )
    upload = client.post(
        "/api/workflow/resume/upload",
        files={"file": ("jordan.txt", resume_text.encode(), "text/plain")},
    )
    assert upload.status_code == 200
    assert "Python developer" in upload.json()["text"]
    assert upload.json()["filename"] == "jordan.txt"
    assert upload.json()["fileType"] == "TXT"
    assert upload.json()["pageCount"] is None
    assert "analysis" not in upload.json()

    match = client.post(
        "/api/workflow/match",
        json={
            "resume_text": resume_text,
            "job_title": "Data analyst",
            "company": "Example",
            "job_link": "https://example.test/jobs/1",
            "job_description": "Analyze datasets and build reports with Python, SQL, and Tableau.",
            "required_skills": ["Python", "SQL", "Tableau"],
        },
    )
    assert match.status_code == 200
    result = match.json()
    assert result["job"]["link"] == "https://example.test/jobs/1"
    assert "Python" in result["skillsPresent"]
    assert "Tableau" in result["skillsMissing"]
    assert result["resumeAnalysis"]["metrics"]["wordCount"] > 0
    assert "not a hiring probability" in result["scoringMethod"]["decisionNotice"]


def test_guest_screening_ranks_valid_csv_rows_and_reports_invalid_rows(client: TestClient):
    upload = client.post(
        "/api/workflow/screen",
        data={
            "job_title": "Data analyst",
            "company": "Example",
            "job_description": "Analyze datasets and build reports with Python, SQL, and Tableau.",
            "required_skills": '["Python","SQL","Tableau"]',
            "preferred_skills": "[]",
        },
        files={
            "file": (
                "applicants.csv",
                b'name,email,resume_text\n'
                b'Jordan,jordan@example.test,"Python SQL developer with data analysis project experience"\n'
                b'Invalid,invalid@example.test,short\n'
                b'Jordan,jordan@example.test,"Python SQL developer with data analysis project experience"\n',
                "text/csv",
            )
        },
    )
    assert upload.status_code == 200
    result = upload.json()
    assert result["validCount"] == 1
    assert result["invalidCount"] == 2
    assert result["candidates"][0]["rank"] == 1
    assert result["candidates"][0]["name"] == "Jordan"
    assert result["invalidRows"][0]["row"] == 3
    assert "screening aid only" in result["note"]


def test_guest_screening_rejects_non_csv_upload(client: TestClient):
    response = client.post(
        "/api/workflow/screen",
        data={
            "job_title": "Data analyst",
            "job_description": "Analyze datasets and build reports with Python, SQL, and Tableau.",
        },
        files={"file": ("applicants.txt", b"name,resume_text", "text/plain")},
    )
    assert response.status_code == 415


def test_bulk_resume_upload_processes_pdf_docx_zip_and_candidate_csv(client: TestClient):
    recruiter_token = register(client, "recruiter", "bulk-recruiter@example.test")
    client.headers["Authorization"] = f"Bearer {recruiter_token}"
    job = client.post(
        "/api/jobs",
        json={
            "title": "Data Engineer",
            "company": "Example",
            "description": "Build data systems with Python and SQL, improve reliable reporting.",
            "required_skills": ["Python", "SQL"],
        },
    )
    assert job.status_code == 200
    job_id = job.json()["id"]

    pdf = pymupdf.open()
    pdf.new_page().insert_text(
        (72, 72),
        "Jordan Rivera\njordan@example.test\nSKILLS\nPython SQL\nEXPERIENCE\nBuilt data pipelines with Python and SQL.",
    )
    pdf_bytes = pdf.tobytes()
    pdf.close()

    docx = Document()
    docx.add_paragraph("Casey Morgan")
    docx.add_paragraph("casey@example.test")
    docx.add_heading("Skills", level=1)
    docx.add_paragraph("Python SQL")
    docx.add_heading("Projects", level=1)
    docx.add_paragraph("Built a reporting project using Python and SQL.")
    docx_stream = io.BytesIO()
    docx.save(docx_stream)
    docx_bytes = docx_stream.getvalue()
    zipped_docx = Document()
    zipped_docx.add_paragraph("Python SQL engineer with platform project experience.")
    zipped_docx_stream = io.BytesIO()
    zipped_docx.save(zipped_docx_stream)

    archive_stream = io.BytesIO()
    with zipfile.ZipFile(archive_stream, "w") as archive:
        archive.writestr("inside.docx", zipped_docx_stream.getvalue())
        archive.writestr("../escape.pdf", pdf_bytes)

    details_csv = (
        b"filename,name,email,phone\n"
        b"jordan.pdf,Jordan Rivera,jordan@example.test,555-0101\n"
        b"casey.docx,Casey Morgan,casey@example.test,555-0102\n"
        b"inside.docx,Avery Stone,avery@example.test,555-0103\n"
    )
    response = client.post(
        f"/api/jobs/{job_id}/candidates/bulk-upload",
        files=[
            ("files", ("jordan.pdf", pdf_bytes, "application/pdf")),
            ("files", ("casey.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
            ("files", ("batch.zip", archive_stream.getvalue(), "application/zip")),
            ("candidate_csv", ("candidate-details.csv", details_csv, "text/csv")),
        ],
    )
    assert response.status_code == 200
    result = response.json()
    assert result["successCount"] == 3, result["results"]
    assert result["failedCount"] == 1
    assert any("Unsafe ZIP path" in item.get("error", "") for item in result["results"])
    assert {item["name"] for item in result["results"] if item["status"] == "success"} == {
        "Jordan Rivera", "Casey Morgan", "Avery Stone",
    }

    candidates = client.get(f"/api/jobs/{job_id}/candidates")
    assert candidates.status_code == 200
    candidate_rows = candidates.json()
    assert len(candidate_rows) == 3
    jordan = next(item for item in candidate_rows if item["email"] == "jordan@example.test")
    assert jordan["resumeFilename"] == "jordan.pdf"
    assert jordan["profile"]["phone"] == "555-0101"
    assert jordan["reviewStatus"] == "Analyzed"
    assert jordan["match"]["skillMatchPercent"] == 100

    downloaded = client.get(f"/api/candidates/{jordan['id']}/resume")
    assert downloaded.status_code == 200
    assert downloaded.content == pdf_bytes
    assert "jordan.pdf" in downloaded.headers["content-disposition"]

    duplicate = client.post(
        f"/api/jobs/{job_id}/candidates/bulk-upload",
        files={"files": ("jordan-copy.pdf", pdf_bytes, "application/pdf")},
    )
    assert duplicate.status_code == 200
    assert duplicate.json()["duplicateCount"] == 1

    shortlisted = client.post(f"/api/jobs/{job_id}/shortlist", json={"limit": 1})
    assert shortlisted.status_code == 200
    assert shortlisted.json()["shortlistedCount"] == 1
    updated = client.get(f"/api/jobs/{job_id}/candidates").json()
    assert sum(item["shortlisted"] for item in updated) == 1
    assert any(item["reviewStatus"] == "AI shortlisted" for item in updated)

    reanalyzed = client.post(f"/api/jobs/{job_id}/screen")
    assert reanalyzed.status_code == 200
    after_reanalysis = client.get(f"/api/jobs/{job_id}/candidates").json()
    assert sum(item["shortlisted"] for item in after_reanalysis) == 1
    assert any(item["reviewStatus"] == "AI shortlisted" for item in after_reanalysis)

    profile_update = client.patch(
        f"/api/candidates/{jordan['id']}/profile",
        json={
            "name": "Jordan R.",
            "email": "jordan.r@example.test",
            "phone": "555-0199",
            "skills": ["Python", "SQL"],
            "education": "Computer Science",
            "experience": "Data engineering",
            "projects": "",
            "certifications": "",
        },
    )
    assert profile_update.status_code == 200
    manual = client.patch(
        f"/api/candidates/{jordan['id']}/shortlist",
        json={"shortlisted": True},
    )
    assert manual.status_code == 200
    refreshed = client.get(f"/api/jobs/{job_id}/candidates").json()
    edited = next(item for item in refreshed if item["id"] == jordan["id"])
    assert edited["name"] == "Jordan R."
    assert edited["profile"]["phone"] == "555-0199"
    assert edited["reviewStatus"] == "Manually shortlisted"

    other_token = register(client, "recruiter", "other-recruiter@example.test")
    client.headers["Authorization"] = f"Bearer {other_token}"
    private_download = client.get(f"/api/candidates/{jordan['id']}/resume")
    assert private_download.status_code == 404


def test_match_reports_unlisted_role_skills_as_not_measured():
    result = main.match_texts(
        "A general operations resume with communication experience.",
        "Support customer requests and coordinate team schedules.",
    )

    assert result["skillMatchPercent"] is None
    assert result["skillCoverageStatus"] == "no role skills listed"
    assert result["skillsPresent"] == []
    assert result["skillsMissing"] == []


def test_required_skills_are_deduplicated_and_never_overlap():
    result = main.match_texts(
        "Python and SQL experience",
        "A software role with Python and SQL",
        ["Python", "python", "SQL"],
    )

    assert result["skillMatchPercent"] == 100
    assert result["skillsPresent"] == ["Python", "SQL"]
    assert result["skillsMissing"] == []


def create_text_pdf(*pages: str) -> bytes:
    document = pymupdf.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 72), text)
    content = document.tobytes()
    document.close()
    return content


def create_scanned_pdf() -> bytes:
    source = pymupdf.open()
    source_page = source.new_page(width=612, height=792)
    source_page.insert_text((50, 80), "Jordan Rivera", fontsize=24)
    source_page.insert_text((50, 130), "Python developer with SQL experience", fontsize=18)
    image = source_page.get_pixmap(dpi=150, alpha=False).tobytes("png")
    source.close()

    document = pymupdf.open()
    page = document.new_page(width=612, height=792)
    page.insert_image(page.rect, stream=image)
    content = document.tobytes()
    document.close()
    return content


def test_extraction_preserves_short_text_and_reports_quality():
    result = main.extract_document("short.txt", b"Python developer")

    assert result["text"] == "Python developer"
    assert result["extractionStatus"] == "text"
    assert result["qualityWarning"]


def test_empty_pdf_is_reported_as_empty_document():
    document = pymupdf.open()
    document.new_page()
    content = document.tobytes()
    document.close()

    with pytest.raises(main.HTTPException) as error:
        main.extract_document("empty.pdf", content)

    assert error.value.status_code == 422
    assert "appears to be empty" in error.value.detail


def test_mult_page_pdf_extraction_reports_pages_and_preserves_lines():
    content = create_text_pdf(
        "Jordan Rivera\nPython developer",
        "Experience\nBuilt reporting tools with SQL",
    )

    result = main.extract_document("multi-page.pdf", content)

    assert result["pageCount"] == 2
    assert "Jordan Rivera\nPython developer" in result["text"]
    assert "Experience\nBuilt reporting tools with SQL" in result["text"]


def test_docx_table_and_header_content_are_extracted():
    document = Document()
    document.sections[0].header.paragraphs[0].text = "Jordan Rivera"
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Skills"
    table.cell(0, 1).text = "Python and SQL"
    table.cell(1, 0).text = "Experience"
    table.cell(1, 1).text = "Built a reporting project"
    content = io.BytesIO()
    document.save(content)

    extracted = main.extract_document("table-resume.docx", content.getvalue())

    assert "Jordan Rivera" in extracted["text"]
    assert "Python and SQL" in extracted["text"]
    assert "Built a reporting project" in extracted["text"]


def test_scanned_pdf_uses_ocr_fallback(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(main, "_tesseract_executable", lambda: "tesseract")
    monkeypatch.setattr(
        main,
        "_run_tesseract_ocr",
        lambda page, executable: "Jordan Rivera\nPython developer with SQL experience",
    )

    result = main.extract_document("scanned.pdf", create_scanned_pdf())

    assert result["extractionStatus"] == "ocr"
    assert "Jordan Rivera" in result["text"]
    assert result["pageCount"] == 1


def test_scanned_pdf_explains_when_tesseract_is_unavailable(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(main, "_tesseract_executable", lambda: None)

    with pytest.raises(main.HTTPException) as error:
        main.extract_document("scanned.pdf", create_scanned_pdf())

    assert error.value.status_code == 422
    assert "OCR is unavailable" in error.value.detail
    assert "Tesseract" in error.value.detail


@pytest.mark.parametrize(
    ("filename", "content", "message"),
    [
        ("empty.txt", b"", "appears to be empty"),
        ("blank.txt", b" \n\t ", "appears to be empty"),
        ("corrupt.pdf", b"%PDF-1.7\nnot a real PDF", "couldn't extract text from this PDF"),
        ("unsupported.rtf", b"Some readable text", "Unsupported file format"),
    ],
)
def test_invalid_uploads_return_specific_errors(filename: str, content: bytes, message: str):
    with pytest.raises(main.HTTPException) as error:
        main.extract_document(filename, content)

    assert error.value.status_code in {415, 422}
    assert message.casefold() in error.value.detail.casefold()


def test_upload_endpoint_returns_preview_before_analysis(client: TestClient):
    token = register(client, "candidate", "preview@example.test")
    client.headers["Authorization"] = f"Bearer {token}"
    response = client.post(
        "/api/resumes/upload",
        files={"file": ("short.txt", b"Python developer", "text/plain")},
    )

    assert response.status_code == 200
    assert response.json()["qualityWarning"]
    assert "analysis" not in response.json()

    saved = client.post(
        "/api/resumes",
        json={"name": "Short", "filename": "short.txt", "text": "Python developer"},
    )
    assert saved.status_code == 200
    assert saved.json()["analysis"]["metrics"]["wordCount"] == 2
    updated = client.put(
        f"/api/resumes/{saved.json()['id']}",
        json={"name": "Short", "filename": "short.txt", "text": "Python developer with SQL experience"},
    )
    assert updated.status_code == 200
    assert len(client.get("/api/resumes").json()) == 1
    short_match = client.post(
        "/api/workflow/match",
        json={
            "resume_text": "Python",
            "job_title": "Python developer",
            "job_description": "Build software with Python and collaborate with a product team.",
        },
    )
    assert short_match.status_code == 200
    assert "Python" in short_match.json()["skillsPresent"]
