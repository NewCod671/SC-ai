"""Tests for importing answers from Codex-exported Excel workbooks."""
import asyncio
from tempfile import SpooledTemporaryFile
from fastapi import HTTPException, UploadFile
import pytest
from app import agent_mode, main
from app.models import Standard
from app.reporting import excel, native_sc
from app.schemas import CreateAssessment, ProcessingModeInput, ReplaceAnswers, RunInput
from .fixtures import patch_cell
from .test_codex_agent_mode import fixture
from .test_standard_skills import db  # noqa: F401


def _upload(db, assessment_id: str, data: bytes):
    upload = SpooledTemporaryFile(max_size=10 * 1024 * 1024)
    try:
        upload.write(data)
        upload.seek(0)
        return asyncio.run(
            main.upload_answers(assessment_id, UploadFile(filename='assessment.xlsx', file=upload), db)
        )
    finally:
        upload.close()


def test_import_codex_exported_standard_workbook_and_reject_stale(db, monkeypatch):
    s, a, _ = fixture(db, monkeypatch)
    main.set_processing_mode(a['id'], ProcessingModeInput(mode='codex', expected_version=2), db)
    run = main.run_assessment(a['id'], RunInput(authorize_external=True), db)

    exported = agent_mode.export_run(db, a['id'], run['id'])
    uploaded_manifest = excel.read_manifest(exported)
    assert uploaded_manifest is not None
    assert uploaded_manifest['experimental'] is True
    assert uploaded_manifest['agent_run_id'] == run['id']

    edited = patch_cell(exported, 2, 4, 'Updated answer from Codex Excel export')
    updated = _upload(db, a['id'], edited)
    assert updated['current_version'] == 3
    assert updated['answers'][s.controls[0]['id']]['text'] == 'Updated answer from Codex Excel export'

    with pytest.raises(HTTPException) as stale:
        _upload(db, a['id'], edited)
    assert stale.value.status_code == 422
    assert 'stale revision' in stale.value.detail


@pytest.mark.parametrize('pre_run', [True, False])
def test_import_codex_exported_native_sc_workbook(db, monkeypatch, pre_run):
    from io import BytesIO
    from zipfile import ZipFile, ZIP_DEFLATED
    from openpyxl.utils import coordinate_to_tuple
    from .test_codex_agent_mode import finding
    from app import codex_provider

    template = native_sc.TEMPLATE.read_bytes()
    refs = native_sc.source()[1]
    all_controls = [
        {'id': cid, 'requirement': ref['requirement'], 'department': 'IT', 'row': ref['row']}
        for cid, ref in refs.items()
    ]
    mapping = {
        'export_profile': native_sc.PROFILE,
        'sheet': 'Clause 4-10',
        'header_row': 19,
        'columns': {'control_id': 'A', 'requirement': 'U', 'department': 'AC', 'answer': 'AE', 'status': 'AD', 'result': 'AD'},
    }
    s = Standard(name='ISO/IEC 27001:2022', version='SC-V1', controls=all_controls, mapping=mapping, template=template, changes={})
    db.add(s)
    db.commit()

    a = main.create_assessment(
        CreateAssessment(
            name='SC Native Codex Import',
            standard_id=s.id,
            context={'company': 'Example Co', 'business_type': 'Tech', 'departments': ['IT']},
        ),
        db,
    )
    answers = {c['id']: {'status': 'unanswered', 'text': 'Initial note'} for c in all_controls}
    a = main.save_answers(a['id'], ReplaceAnswers(expected_version=1, answers=answers), db)
    a = main.set_processing_mode(a['id'], ProcessingModeInput(mode='codex', expected_version=2), db)

    monkeypatch.setattr(codex_provider, 'health', lambda: {'available': True, 'version': 'synthetic-cli', 'code': 'ready'})

    class BatchCodex:
        name = 'codex:synthetic'

        def __init__(self, bundle=None):
            self.usage_calls = []

        def assess_controls(self, cases):
            self.usage_calls.append({'prompt_tokens': 10, 'completion_tokens': 5, 'generation_seconds': None, 'control_ids': [c['control_id'] for c in cases]})
            return [finding(c) for c in cases]

        def assess_control(self, case):
            self.usage_calls.append({'prompt_tokens': 10, 'completion_tokens': 5, 'generation_seconds': None})
            return finding(case)

    monkeypatch.setattr(codex_provider, 'CodexProvider', BatchCodex)
    before_run = main.assessment_workbook(a['id'], db, header={'company':'Private client','team':'Lead auditor'})[1]
    workbook=excel.read(before_run)
    assert workbook['Scope']['B4'].value=='Private client'
    assert workbook['Annex 5-8']['AD6'].value=='Lead auditor'
    assert all(not workbook[ref['sheet']][f"{ref['answer']}{ref['row']}"].value for ref in refs.values())
    workbook.close()
    with ZipFile(BytesIO(before_run)) as archive:
        assert b'absPath' not in archive.read('xl/workbook.xml')
    run = main.run_assessment(a['id'], RunInput(authorize_external=True), db)
    exported = agent_mode.export_run(db, a['id'], run['id'])

    first = all_controls[0]
    ref = refs[first['id']]
    if not pre_run:
        unchanged = _upload(db, a['id'], exported)
        assert unchanged['current_version'] == 2
        assert unchanged['imported_count'] == 0
        assert unchanged['imported_interviewees'] == {}
        assert unchanged['answers'][first['id']]['text'] == 'Initial note'
    with ZipFile(BytesIO(before_run if pre_run else exported)) as z:
        parts = {n: z.read(n) for n in z.namelist()}
    path = excel.sheet_path(parts, ref['sheet'])
    root = excel.xml(parts[path])
    r, col = coordinate_to_tuple(f'{ref["answer"]}{ref["row"]}')
    excel.set_cell(root, r, col, 'Edited in Excel after Codex run')
    parts[path] = excel.ET.tostring(root)
    buf = BytesIO()
    with ZipFile(buf, 'w', ZIP_DEFLATED) as z:
        for n, v in parts.items():
            z.writestr(n, v)
    edited = buf.getvalue()

    updated = _upload(db, a['id'], edited)
    assert updated['current_version'] == 3
    assert updated['answers'][all_controls[1]['id']]['text']=='Initial note'
    assert updated['answers'][first['id']]['text'] == 'Edited in Excel after Codex run'

    with pytest.raises(HTTPException) as stale:
        _upload(db, a['id'], edited)
    assert stale.value.status_code == 422
