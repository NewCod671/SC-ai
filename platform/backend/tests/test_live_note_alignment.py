"""Opt-in live Codex regression. Only synthetic notes enter the in-memory assessment."""
import os

import pytest

from app import main
from app.schemas import NoteReviewInput, ProcessingModeInput, ReplaceAnswers, RunInput
from .test_review_assessment_alignment import _create_standard, _create_assessment
from .test_standard_skills import db  # noqa: F401


@pytest.mark.skipif(os.getenv('SC_LIVE_ALIGNMENT') != '1', reason='requires signed-in Codex')
def test_supplier_exception_and_unknown_independent_review(db):
    rows = [
        ('A.5.19', 'Information security in supplier relationships',
         'All suppliers risk tiered by Procurement before onboarding. Security questionnaire checked against access and data risk. Annual review due for all active suppliers.'),
        ('A.5.20', 'Addressing information security within supplier agreements',
         'Procurement tracks same supplier register. 12 of 13 annual reviews current. One support vendor review 2 weeks late, restricted access and weekly alerts still active.'),
        ('A.5.35', 'Independent review of information security', 'Security review planned.'),
    ]
    controls = [{'id': cid, 'requirement': title, 'row': i} for i, (cid, title, _) in enumerate(rows, 2)]
    standard = _create_standard(db, name='ISO/IEC 27001:2022', version='SC-V1', controls=controls)
    a = _create_assessment(db, standard.id)
    a = main.save_answers(a['id'], ReplaceAnswers(expected_version=a['current_version'],
        answers={cid: {'status': 'unanswered', 'text': note} for cid, _, note in rows}), db)
    a = main.set_processing_mode(a['id'], ProcessingModeInput(mode='codex', expected_version=a['current_version']), db)
    checks = {}
    for cid, _, note in (rows[0], rows[2]):
        result = main.review_clause_note(a['id'], NoteReviewInput(expected_version=a['current_version'],
            control_id=cid, text=note, processing_mode='codex', authorize_external=True), db)
        checks[cid] = (result['requires_review'], result['missing_details'])
    run = main.run_assessment(a['id'], RunInput(authorize_external=True), db)
    grades = {f['control_id']: f['audit']['category'] for f in run['results']}
    assert not run['analysis_plan']['failed_control_ids']
    assert (checks['A.5.19'][0], grades['A.5.19']) == (False, 'nc_minor'), (checks, grades)
    assert (checks['A.5.35'][0], grades['A.5.35']) == (True, 'needs_review'), (checks, grades)


@pytest.mark.skipif(os.getenv('SC_LIVE_ALIGNMENT') != '1', reason='requires signed-in Codex')
def test_disruption_security_normative_boundary_alignment(db):
    requirement = (
        '5.29 Information security during disruption\n\n'
        '1. Are information security requirements included in the business continuity management processes?\n'
        '2. Are plans developed, implemented, tested, reviewed, and evaluated to maintain or restore the security of information for critical business processes after disruption?\n'
        '3. Has the organization implemented and maintained:\n'
        'a) Information security controls and supporting systems within business continuity and ICT continuity plans?\n'
        'b) Processes to maintain information security controls during disruption?\n'
        'c) Compensating controls for information security controls that cannot be maintained during disruption?\n'
        '4. Has the organization considered and prioritized the consequences of loss of confidentiality and integrity of information, along with availability, in the business impact analysis and risk assessment?'
    )
    note = (
        '- Continuity plan keeps access controls, logging and encryption active during outages\n'
        '- Emergency accounts remain named and time-limited; incident commander approves temporary deviations\n'
        '- Standby site uses same network and IAM baseline; paper visitor log used if badge reader fails\n'
        '- Continuity exercises check security controls; last exercise missed SIEM forwarding from one recovery host; local logs retained and replayed, relay fixed and retested successfully with no production impact'
    )
    controls = [{'id': 'A.5.29', 'requirement': requirement, 'row': 2}]
    standard = _create_standard(db, name='ISO/IEC 27001:2022', version='SC-V1', controls=controls)
    a = _create_assessment(db, standard.id)
    a = main.save_answers(a['id'], ReplaceAnswers(expected_version=a['current_version'],
        answers={'A.5.29': {'status': 'unanswered', 'text': note}}), db)
    a = main.set_processing_mode(a['id'], ProcessingModeInput(mode='codex', expected_version=a['current_version']), db)
    check = main.review_clause_note(a['id'], NoteReviewInput(expected_version=a['current_version'],
        control_id='A.5.29', text=note, processing_mode='codex', authorize_external=True), db)
    run = main.run_assessment(a['id'], RunInput(authorize_external=True), db)
    grade = run['results'][0]['audit']['category']
    assert not run['analysis_plan']['failed_control_ids']
    assert check['requires_review'] is False, check
    assert grade == 'comply', (check, run['results'][0])
