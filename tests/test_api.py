import base64
import io
import sys
from types import SimpleNamespace
from fastapi.testclient import TestClient
from openpyxl import load_workbook
import server

def client():
    assert hasattr(server,'app')
    return TestClient(server.app)

def test_sample_and_mapping():
    c=client()
    sample=c.get('/api/sample').json()
    assert len(sample['sources'])>=6
    data={'data':sample['data']}
    preview=c.post('/api/inspect',json=data).json()
    assert len(preview)>=2
    data.update(sheet='Security',question_col='B',answer_col='C',start_row=2)
    rows=c.post('/api/rows',json=data).json()
    assert len(rows)==8 and 'encrypted' in rows[0]['question']
    assert c.post('/api/export',json={**data,'reviews':[]}).status_code==400
    reviews=[dict(row=r['row'],answer='Test answer',status='approved') for r in rows]
    res=c.post('/api/export',json={**data,'reviews':reviews})
    assert res.status_code==200
    book=load_workbook(io.BytesIO(res.content))
    assert book['Security']['C2'].value=='Test answer'
    assert len(book.sheetnames)==2
    assert load_workbook(io.BytesIO(base64.b64decode(sample['data'])))['Security']['C2'].value is None

def test_api_boundary():
    c=client()
    assert c.post('/api/inspect',json={'data':'%%%'}).status_code==400
    assert c.post('/api/inspect',json={'data':'abc'},headers={'Origin':'https://example.com'}).status_code==403
    assert c.post('/api/pdf',json={'data':'b29wcw=='}).status_code==400

def test_live_own_report_abstention():
    c=client()
    sample=c.get('/api/sample').json()
    res=c.post('/api/draft',json={'questions':['Do you have a current SOC 2 Type II report?','How is customer data encrypted at rest?'],'sources':sample['sources'],'company':'Atlas Labs'})
    assert res.status_code==200
    obj=res.json()
    assert obj['calls']>0
    assert obj['drafts'][0]['blocked'] and not obj['drafts'][0]['answer']
    assert 'AES' in obj['drafts'][1]['answer']


def test_export_rejects_missing_duplicate_and_extra_dispositions():
    c = client()
    data = dict(
        data=c.get("/api/sample").json()["data"], sheet="Security",
        question_col="B", answer_col="C", start_row=2,
    )
    rows = c.post("/api/rows", json=data).json()
    approved = [dict(row=row["row"], answer="Reviewed", status="approved") for row in rows]
    for reviews in (
        approved[:-1],
        [*approved[:-1], approved[0]],
        [*approved, dict(row=999, answer="Reviewed", status="approved")],
        [*approved[:-1], {**approved[-1], "status": "draft"}],
        [*approved[:-1], {**approved[-1], "status": "gap", "answer": "  "}],
    ):
        response = c.post("/api/export", json={**data, "reviews": reviews})
        assert response.status_code == 400
        assert isinstance(response.json()["detail"], str)

    reviewed = [*approved[:-1], {**approved[-1], "status": "gap", "answer": "Evidence unavailable"}]
    response = c.post("/api/export", json={**data, "reviews": reviewed})
    assert response.status_code == 200
    assert load_workbook(io.BytesIO(response.content))["Security"]["C9"].value == "Evidence unavailable"


def test_service_enforces_origin_and_request_format(monkeypatch):
    c = client()
    assert c.get("/api/sample", headers={"Host": "example.com"}).status_code == 403
    assert c.get("/api/sample", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert c.get("/api/sample", headers={"Origin": "http://testserver"}).status_code == 200
    response = c.post("/api/inspect", content="{", headers={"Content-Type": "application/json"})
    assert response.status_code == 400
    assert isinstance(response.json()["detail"], str)
    assert c.post("/api/inspect", content='{"data":"abc"}').status_code == 400
    monkeypatch.setattr(server, "BODY_LIMIT", 16)
    response = c.post("/api/inspect", content=iter([b'{"data": "', b'A' * 100, b'"}']),
                      headers={"Content-Type": "application/json"})
    assert response.status_code == 400
    assert "too large" in response.json()["detail"]


def test_sample_variants_use_distinct_subsets_and_titles():
    c = client()
    full = c.get("/api/sample").json()
    first = c.get("/api/sample?variant=1").json()
    second = c.get("/api/sample?variant=2").json()
    questions = []
    titles = []
    for sample in (full, first, second):
        book = load_workbook(io.BytesIO(base64.b64decode(sample["data"])))
        titles.append(book["Instructions"]["B2"].value)
        questions.append({cell.value for cell in book["Security"]["B"][1:]})
        assert sample["sources"] == full["sources"]
        assert sample["title"] == titles[-1]
    assert len(set(titles)) == 3
    assert questions[1] < questions[0] and questions[2] < questions[0]
    assert questions[1].isdisjoint(questions[2])
    assert questions[1] | questions[2] == questions[0]
    assert c.get("/api/sample?variant=3").status_code == 400


def test_pdf_extracts_selectable_text():
    text = b"BT /F1 12 Tf 20 30 Td (Employees use multi-factor authentication.) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
         b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text),
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(b"%d 0 obj\n%s\nendobj\n" % (index, obj))
    xref = len(pdf)
    pdf.extend(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets:
        pdf.extend(b"%010d 00000 n \n" % offset)
    pdf.extend(b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref)

    response = client().post("/api/pdf", json={"data": base64.b64encode(pdf).decode()})
    assert response.status_code == 200
    assert response.json()["text"] == "Employees use multi-factor authentication."


def test_generation_dispatches_question_and_verbatim_quote(monkeypatch):
    payload = {
        "question": "How are employee accounts protected?",
        "quote": "  Employees use multi-factor authentication.  ",
    }
    calls = []

    def local_generate(question, quote):
        calls.append((question, quote))
        return {"text": "Multi-factor authentication protects employee accounts.", "engine": "stub"}

    monkeypatch.setitem(sys.modules, "generation", SimpleNamespace(generate=local_generate))
    response = client().post("/api/generate", json=payload)
    assert response.status_code == 200
    assert response.json() == {"text": "Multi-factor authentication protects employee accounts.",
                               "engine": "stub"}
    assert calls == [(payload["question"], payload["quote"])]

    for invalid in ({**payload, "quote": " "}, {**payload, "question": ""}, {"question": "Missing quote"}):
        response = client().post("/api/generate", json=invalid)
        assert response.status_code == 400
        assert isinstance(response.json()["detail"], str)
    assert len(calls) == 1


def test_generation_reports_unavailable_local_backend(monkeypatch):
    c = client()
    payload = {"question": "When are backups run?", "quote": "Backups run daily."}
    monkeypatch.setitem(sys.modules, "generation", None)
    response = c.post("/api/generate", json=payload)
    assert response.status_code == 400
    assert "unavailable" in response.json()["detail"]
    assert c.get("/api/sample").status_code == 200

    def missing_model(_question, _quote):
        raise ValueError("Local model files are missing.")

    monkeypatch.setitem(sys.modules, "generation", SimpleNamespace(generate=missing_model))
    response = c.post("/api/generate", json=payload)
    assert response.status_code == 400
    assert response.json() == {"detail": "Local model files are missing."}


def test_browser_module_and_font_types():
    c=client()
    assert 'javascript' in c.get('/app.mjs').headers['content-type']
    assert 'font/woff2' in c.get('/inter.woff2').headers['content-type']
