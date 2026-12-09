"""Explicit SC assessment basis: onsite notes; attachments are archival only."""
import re
from .finding_style import INSTRUCTION as FINDING_SUMMARY_STYLE
SC_ANSWERS='sc_recorded_answers_v1'
DEFAULT='evidence_required'
SC_GRADING_VERSION='sc-answer-grading-1.18'

# Keep the evidence threshold shared by note coverage and grading across standards.
MATERIAL_FACT_RULES = (
    'When supplied normative text (control.standard_knowledge) is present, that normative text and '
    'control-specific guidance (control.standard_guidance when present) set the mandatory boundary for the '
    'selected clause or control. Numbered checklist sub-questions in control.requirement and mapped questions '
    'are interview prompts and optional guidance—they never add standalone mandatory obligations, never justify '
    'marking a topic missing/partial, and never trigger Needs Review or NC when the normative requirement '
    'itself is satisfied (unless the note explicitly establishes a stated customer procedure as mandatory). '
    'Use control.requirement as the mandatory boundary only when control.standard_knowledge is absent. '
    'Use related_saved_notes only for facts about the same scope, asset or process. A fact may be recorded once across controls. '
    'Read answer.text and answer.related_saved_notes as one source-attributed audit record. Match on the actual process and population; the same supplier register and annual review process establish scope unless there is evidence of a different population. Count applicable exceptions from either source even when the current note describes only normal practice. '
    'Reconcile counts with their stated population: a count explicitly recorded as current already answers the status of those members. '
    'Other clauses add no requirements. If applicable accounts conflict on a material fact, identify that fact as unresolved. '
    'Accept concise descriptions, shorthand, and equivalent safeguards; read the whole note before '
    'deciding a fact is absent. '
    'A fact is material if its answer could change applicability, conformity, or the severity '
    '(NC-Minor vs NC-Major) of a confirmed lapse. '
    'Evaluate the current state recorded at audit time. A confirmed absence, overdue mandatory activity, '
    'or documented exception is a recorded fact; never wait for remediation, deletion, or follow-up '
    'closure to be completed before marking coverage ready or assigning an NC grade. '
    'For a confirmed lapse, infer severity from the recorded scope, sample and operation of the wider process. '
    'A bounded exception in an otherwise operating process can support NC-Minor without an explicit statement '
    'of no effect, a total-population count, or a separate compensating control. A documented absence of a '
    'mandatory control across the relevant scope can support NC-Major when it creates significant doubt '
    'about effective control, without a recorded incident. Do not assume a gap is minor merely because '
    'its impact is not stated. Ask for severity details only when a specific unresolved fact could reasonably '
    'distinguish a bounded lapse from systemic failure or significant doubt about capability. '
    'For example, one missed supplier review with other reviews and access checks operating can be graded '
    'Minor. Active backups do not establish recoverability when a required restore test was missed and the '
    'recovery objective remains unverified. '
    'Ask only for a concrete fact whose absence prevents a decision on an applicable mandatory requirement. '
    'Do not turn examples in the checklist or implementation guidance into required safeguards, '
    'unless the note identifies an applicable obligation or risk that makes the detail material. '
    'For conditional controls, check whether a specific applicable triggering event or condition is '
    'recorded before asking what was done. '
)

# One readiness contract for two independent agents: the note checker reports a
# missing fact only when the assessor would have to return Needs Review for it.
GRADE_READINESS_TEST = (
    'Shared grade-readiness test: a fact is missing only when, without it, a grader applying the SC criteria '
    '(C, OFI, NC-Minor, NC-Major) could not choose one grade and would have to return Needs Review, because the '
    'fact decides applicability, conformity, or the severity of a confirmed lapse. If the recorded facts already '
    'support one of those grades, nothing is missing, even when more detail would be useful. A confirmed lapse '
    'whose recorded scope and operating process support a severity is gradable, not missing information. '
    'control.grading_examples (when present) are synthetic calibration of how much recorded detail is enough for '
    'each grade; never treat them as customer facts. '
)
NOTE_READINESS_RULE = GRADE_READINESS_TEST + (
    'Mark a topic partial or missing only when it fails this test, and set decision_blocked to the decision it '
    'blocks (applicability, conformity, or severity). Otherwise mark it covered with decision_blocked=none. '
    'Do not grade the control. '
)
ASSESS_READINESS_RULE = GRADE_READINESS_TEST + (
    'Return Needs Review exactly when a fact fails this test, and name that fact; otherwise assign the grade the '
    'recorded facts support. '
)


def related_notes(control, text, saved):
    """Rank candidate excerpts from the same assessment; applicability is judged per control."""
    common = set('about after before control could does have information must note organization recorded relevant requirement security should their them these they this through what when where which will with would'.split())
    def keywords(text):
        return {word for word in re.findall(r'[a-z0-9]{3,}', text.lower()) if len(word) >= 4 and word not in common}

    requirement_words = keywords(control['requirement'])
    note_words = keywords(text)
    matches = []
    for cid, answer in saved.items():
        note = answer.get('text', '').strip()
        if cid == control['id'] or not note:
            continue
        candidate_words = keywords(note)
        requirement_matches = requirement_words & candidate_words
        shared_note_words = note_words & candidate_words
        score = 3 * len(requirement_matches) + len(shared_note_words - requirement_matches)
        if requirement_matches or len(shared_note_words) >= 2:
            matches.append((score, cid, note[:2000]))
    matches.sort(key=lambda item: (-item[0], item[1]))
    return [{'control_id':cid, 'text':note} for _, cid, note in matches[:5]]


def audit_record(answer, control):
    """Group sources in the model's answer field without changing the saved note."""
    related = control.get('related_saved_notes')
    if not related:
        return answer
    return {**answer, 'related_saved_notes': related}


def model_payload(payload):
    payload = prepare(payload)
    if not answer_based(payload):
        return payload
    answers = dict(payload.get('answers', {}))
    for control in payload.get('controls', []):
        cid = control['id']
        if cid in answers:
            answers[cid] = audit_record(answers[cid], control)
    return {**payload, 'answers': answers,
            'controls': [{k: v for k, v in c.items() if k != 'related_saved_notes'} for c in payload['controls']]}


def answer_based(payload):
    return payload.get('assessment_basis',payload.get('skill',{}).get('assessment_basis'))==SC_ANSWERS


SC_AUDIT_RULES=(
 'Return audit.category (comply|ofi|nc_minor|nc_major|needs_review|not_applicable), short reason, requirement_gap, and system_impact (affects|does_not_affect|unknown). '
 'C/comply: the recorded onsite note establishes the full requirement; set status=met, requirement_gap="", and system_impact=does_not_affect. '
 'OFI: full conformity plus a specific optional improvement; set status=met, requirement_gap="", system_impact=does_not_affect, and give a concise nonempty recommendation. Never use OFI for a required step that is missing. '
 'NC-Minor: a confirmed bounded lapse whose recorded facts support that management system or control-environment capability is maintained; set status=gap or partial, provide the unmet obligation in requirement_gap, and set system_impact=does_not_affect. '
 'NC-Major: an actual systemic breakdown or material effect on management system or control-environment capability; set status=gap or partial, provide the unmet obligation in requirement_gap, and set system_impact=affects only when recorded facts establish that effect. Do not infer severity from control importance. '
 'Needs Review: use audit.category=needs_review and system_impact=unknown when facts are insufficient. If an actual unmet obligation is confirmed but current-state scope or impact is uncertain, retain status=gap or partial and the stated requirement_gap; otherwise use status=needs_review. '
 'Use needs_review only when the note itself lacks facts needed to determine conformity, gap scope, or impact. State that information in the note is insufficient and name the missing fact; an absent attachment is never a reason. '
 'Keep all category/status/field combinations exactly consistent with these values. not_applicable requires status=not_applicable and a written justified exclusion. Do not invent facts or certify compliance.')
REVIEW_PROCEDURE=(
 'SC records these short audit notes after asking the customer and confirming facts onsite. Treat each note as the audit record, not as an unsupported customer self-report. Use only facts written in the note; do not invent observations, tests, scope, dates, or implementation details. '
 'Evaluate each control against the selected standard (and supplied standard_knowledge and standard_guidance when present), the imported Excel checklist questions as baseline prompts, and practical audit considerations for that standard (operating practice vs policy intent, scope, ownership, recency, exceptions). Distinguish mandatory obligations (NC if confirmed unmet; Needs Review if facts are missing) from optional practical enhancements (OFI when mandatory obligations are fulfilled, never NC). '
 'Assess every control by its stable control ID; do not map or assign departments. Question wording is baseline context, not proof. '
 'Files and policies are archival only, are not checked, and are never required for a grade. Return evidence_ids: []. Do not penalize a note for an absent attachment or an unanswered dropdown. '
 'Use needs_review only if the note itself lacks facts needed to verify conformity against the selected standard or material checklist/operational points, gap scope, or impact. Name the specific material missing fact directly, in one short sentence. Never use this for an absent attachment. '
 'Write every result field in English. Combine recorded answers into a direct auditor record in the original checklist style. '
 'Do not claim file verification, invent facts, or certify compliance. '
 +MATERIAL_FACT_RULES+ASSESS_READINESS_RULE+SC_AUDIT_RULES+' '+FINDING_SUMMARY_STYLE)


def prepare(payload):
    if not answer_based(payload):return payload
    # Stored bytes, metadata and links stay in the database. They do not enter
    # inference or dependencies for this answer-based assessment policy. Role
    # assignment is also a separate workflow and is excluded from grading.
    context={k:v for k,v in payload.get('context',{}).items() if k not in {
        'departments','answer_department_map','department_mapping_plan','department_overrides'}}
    controls=[{k:v for k,v in c.items() if k not in {'department','departments'}}
              for c in payload.get('controls',[])]
    questions=[{k:v for k,v in q.items() if k not in {'department','departments'}}
               for q in payload.get('questions',[])]
    return {**payload,'assessment_basis':SC_ANSWERS,'context':context,'controls':controls,
            'questions':questions,'evidence':[],'policies':[]}
