from __future__ import annotations

import compileall
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ENUM_VALUE_PATTERN = re.compile(r'^\s+[A-Z][A-Z0-9_]+ = "([^"]+)"$', re.MULTILINE)


def generated_enum_values(path: Path) -> list[str]:
    return ENUM_VALUE_PATTERN.findall(path.read_text(encoding="utf-8"))


def check_complaint_create_roundtrip(destination: Path) -> None:
    source = """\
import sys
from typing import get_args, get_type_hints
from uuid import UUID
sys.path.insert(0, sys.argv[1])
from generated.api.complaints.create_complaint import _get_kwargs
from generated.models.complaint_create_request import ComplaintCreateRequest
from generated.models.inspected_complaint_create_request import InspectedComplaintCreateRequest
if set(get_args(get_type_hints(_get_kwargs)['body'])) != {
    ComplaintCreateRequest, InspectedComplaintCreateRequest
}:
    raise RuntimeError('Both typed complaint sources must be accepted by the generated POST')
identifier = '11111111-1111-4111-8111-111111111111'
for model, selector, attribute in [
    (ComplaintCreateRequest, 'originalEarningId', 'original_earning_id'),
    (InspectedComplaintCreateRequest, 'inspectionDecisionId', 'inspection_decision_id'),
]:
    payload = {selector: identifier, 'category': 'bathroom_cleanliness', 'expectedVersion': 0}
    body = model.from_dict(payload)
    request = _get_kwargs(body=body, idempotency_key='complaint-mode-test')
    if (getattr(body, attribute) != UUID(identifier) or request['json'] != payload
            or request['headers']['Idempotency-Key'] != 'complaint-mode-test'):
        raise RuntimeError('Generated complaint POST changed the selected source: ' + selector)
print('Python complaint intake codegen: both typed request variants serialize correctly')
"""
    subprocess.run([sys.executable, "-c", source, str(destination)], check=True)  # noqa: S603


def check_cleaning_history_roundtrip(destination: Path) -> None:
    source = """
import sys
from uuid import UUID
sys.path.insert(0, sys.argv[1])
from generated.api.cleaning_history.adjust_cleaning_submission_pay import _get_kwargs as adjust
from generated.api.cleaning_history.revise_completed_cleaning import _get_kwargs as revise
from generated.models.cleaning_pay_request import CleaningPayRequest
from generated.models.cleaning_revision_request import CleaningRevisionRequest
from generated.models.cleaning_pay_result import CleaningPayResult
from generated.models.cleaning_revision_result import CleaningRevisionResult

job, photo, evidence = [str(UUID(int=n)) for n in (1, 2, 3)]
key = "cleaning-check-716"
def check(command, model, suffix, payload):
    args = command(submission_id=UUID(job), idempotency_key=key, body=model.from_dict(payload))
    assert args["url"] == f"/v1/cleaning-history/{job}/{suffix}"
    assert args["headers"]["Idempotency-Key"] == key and args["json"] == payload

for bomb in (None, {"memo":"extra", "evidencePhotoIds":[evidence]}):
    check(revise, CleaningRevisionRequest, "revisions", dict(expectedRevision=1, changes=dict(
        photoIds=[photo], candleCount=0, roomIssues=[dict(memo="note", evidencePhotoIds=[])],
        bombReport=bomb)))
for kind, amount in (("total", 11000), ("bomb_bonus", 0), ("bomb_bonus", 700)):
    check(adjust, CleaningPayRequest, "pay-adjustments", dict(expectedRevision=2,
        expectedPayRevision=0, expectedAmount=12000, kind=kind, amount=amount, reason="checked"))
pay = dict(submissionId=job, kind="total", revision=2, payRevision=1, previousAmount=12000,
    currentAmount=11000, delta=-1000, bonusStatus="none", bonusAmount=None,
    adjustmentId=evidence, availableWeekStart="2026-12-14")
edit = dict(submissionId=job, revision=2, editableUntil="2026-12-21T00:00:00+09:00",
    canEdit=True, bombReported=False)
assert CleaningPayResult.from_dict(pay).to_dict() == pay
assert CleaningRevisionResult.from_dict(edit).to_dict() == edit
print("Python cleaning history: evidence, replay guards and signed pay delta roundtrip PASS")
"""
    subprocess.run([sys.executable, "-c", source, str(destination)], check=True)  # noqa: S603


def check_performer_correction_roundtrip(destination: Path) -> None:
    source = """\
import sys
from datetime import date
from typing import get_args, get_type_hints
from uuid import UUID

sys.path.insert(0, sys.argv[1])
from generated.api.assignments.preview_cleaning_performer_correction import _get_kwargs
from generated.models.assignment_performer_correction_preview_input import (
    AssignmentPerformerCorrectionPreviewInput,
)
from generated.models.submission_performer_correction_preview_input import (
    SubmissionPerformerCorrectionPreviewInput,
)
from generated.models.performer_correction_history import PerformerCorrectionHistory
from generated.models.performer_correction_preview import PerformerCorrectionPreview
from generated.models.performer_correction_receipt import PerformerCorrectionReceipt

previous, current, work = [str(UUID(int=n)) for n in (1, 2, 3)]
assert set(get_args(get_type_hints(_get_kwargs)["body"])) == {
    AssignmentPerformerCorrectionPreviewInput,
    SubmissionPerformerCorrectionPreviewInput,
}
for model, key in [
    (AssignmentPerformerCorrectionPreviewInput, "assignmentId"),
    (SubmissionPerformerCorrectionPreviewInput, "submissionId"),
]:
    body = {key: work, "maidProfileId": current, "reason": "handoff"}
    assert _get_kwargs(body=model.from_dict(body))["json"] == body
base = dict(
    targetId=work,
    assignmentId=work,
    submissionId=None,
    previousMaidProfileId=previous,
    maidProfileId=current,
    previousDelta=-3000,
    newDelta=3000,
    sourceWeekStart="2026-11-02",
    settlementWeekStart="2026-11-09",
    stage="paid",
)
preview = PerformerCorrectionPreview.from_dict(
    {
        **base,
        "previewToken": "signed-preview",
        "expiresAt": "2026-11-02T10:00:00+00:00",
        "canConfirm": True,
    }
)
assert preview.can_confirm is True and preview.to_dict()["canConfirm"] is True
assert preview.source_week_start == date(2026, 11, 2)
assert preview.settlement_week_start == date(2026, 11, 9) and preview.previous_delta == -3000
receipt = PerformerCorrectionReceipt.from_dict(
    {**base, "correctionId": work, "operationalAssignmentId": None}
)
assert receipt.correction_id == UUID(work) and receipt.to_dict()["operationalAssignmentId"] is None
history = PerformerCorrectionHistory.from_dict(
    {
        "items": [
            {
                **base,
                "correctionId": work,
                "revision": 2,
                "reason": "handoff",
                "recordedAt": "2026-11-02T10:00:00+00:00",
                "postedPreviousDelta": 0,
                "postedNewDelta": 3000,
                "lastPostedWeekStart": "2026-11-09",
            }
        ],
        "hasMore": False,
        "nextBeforeRevision": None,
    }
)
assert history.items[0].posted_previous_delta == 0 and history.items[
    0
].last_posted_week_start == date(2026, 11, 9)
assert history.to_dict()["items"][0]["postedNewDelta"] == 3000
print(
    "Python performer correction codegen: both selectors, signed amounts and settlement dates PASS"
)
"""
    subprocess.run([sys.executable, "-c", source, str(destination)], check=True)  # noqa: S603


def check_manual_payroll_addition_roundtrip(destination: Path) -> None:
    source = """\
import sys
from datetime import date
from uuid import UUID

sys.path.insert(0, sys.argv[1])
from generated.api.payroll.create_manual_payroll_addition import _get_kwargs
from generated.models.manual_payroll_addition_request import ManualPayrollAdditionRequest
from generated.models.manual_payroll_addition_envelope import ManualPayrollAdditionEnvelope
from generated.models.payroll_adjustment import PayrollAdjustment

identifier = str(UUID(int=1))
payload = {
    "maidProfileId": identifier,
    "weekStart": "2026-11-02",
    "amount": 7300,
    "reason": "training",
}
req = ManualPayrollAdditionRequest.from_dict(payload)
assert req.week_start == date(2026, 11, 2)
assert _get_kwargs(body=req, idempotency_key="payroll-addition-check")["json"] == payload
receipt = {"addition": {**payload, "id": identifier, "availableWeekStart": "2026-11-09"}}
response = ManualPayrollAdditionEnvelope.from_dict(receipt)
assert response.addition.available_week_start == date(2026, 11, 9) and response.to_dict() == receipt
common = {
    "adjustmentId": identifier,
    "maidProfileId": identifier,
    "bookVersion": 1,
    "availableWeekStart": "2026-11-09",
    "amount": 7300,
    "currency": "KRW",
    "alreadyClaimed": False,
    "createdAt": "2026-11-09T09:00:00+00:00",
}
for root, reason in [
    ("manualAdditionId", "MANUAL_PAYROLL_ADDITION"),
    ("rootEarningId", "earning_correction"),
]:
    data = {**common, root: identifier, "reasonCode": reason}
    adjustment = PayrollAdjustment.from_dict(data)
    assert adjustment.to_dict() == data
    assert getattr(
        adjustment, "manual_addition_id" if root == "manualAdditionId" else "root_earning_id"
    ) == UUID(identifier)
print("Python manual payroll codegen: typed request, both payroll roots and settlement week PASS")
"""
    subprocess.run([sys.executable, "-c", source, str(destination)], check=True)  # noqa: S603


def check_reset_preview_roundtrip(repository_root: Path, destination: Path) -> None:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node is required for actual reset preview projections")
    cases = subprocess.run(  # noqa: S603
        [
            node,
            "--import",
            "tsx",
            "--input-type=module",
            "-e",
            "import { resetPreviewContractResponses } from './tests/fixtures/reset-preview.ts';"
            "process.stdout.write(JSON.stringify(resetPreviewContractResponses()));",
        ],
        cwd=repository_root,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    roundtrip = """\
import json
import sys
sys.path.insert(0, sys.argv[1])
from generated.models.developer_reset_preview import DeveloperResetPreview
cases = json.load(sys.stdin)
if len(cases) != 8 or len({case['name'] for case in cases}) != 8:
    raise RuntimeError('Expected eight actual reset preview projection cases')
for case in cases:
    body = case['body']
    model = DeveloperResetPreview.from_dict(body)
    if model.to_dict() != body:
        raise RuntimeError('Reset preview generated model changed response: ' + case['name'])
    if not hasattr(model, 'operation_gates'):
        raise RuntimeError('Required nullable operationGates model field is missing')
    if (model.operation_gates is None) != (body['operationGates'] is None):
        raise RuntimeError('Null gate evidence was silently omitted or fabricated')
    if not hasattr(model, 'template_evidence'):
        raise RuntimeError('Required template evidence model field is missing')
print('Python reset preview codegen: eight actual gate/template projections roundtrip PASS')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", roundtrip, str(destination)],
        input=cases.stdout,
        text=True,
        encoding="utf-8",
        check=True,
    )


def check_post_approval_contract(document: dict[str, Any]) -> None:
    base = "/v1/cleaning-history/submissions/{sourceSubmissionId}/supplemental-room-issues"
    expected = {
        "getPostApprovalRoomIssueSource": (base + "/source", "get"),
        "savePostApprovalRoomIssueDraft": (base + "/drafts", "post"),
        "getPostApprovalRoomIssueDraft": (base + "/drafts/{clientReportId}", "get"),
        "listPostApprovalRoomIssueReports": (base, "get"),
        "finalizePostApprovalRoomIssueReport": (base, "post"),
        "getPostApprovalRoomIssueReport": (base + "/{reportId}", "get"),
        "closePostApprovalRoomIssueReport": (base + "/{reportId}/close", "post"),
        "uploadPostApprovalRoomIssueEvidence": (
            base + "/drafts/{clientReportId}/evidence/{evidenceId}/upload",
            "post",
        ),
        "getPostApprovalRoomIssueEvidenceUpload": (
            "/v1/post-approval-room-issue-evidence-uploads/{operationId}",
            "get",
        ),
        "getPostApprovalRoomIssueEvidenceContent": (
            "/v1/post-approval-room-issue-evidence/{evidenceId}/versions/{revision}/content",
            "get",
        ),
        "handoverPostApprovalRoomIssueEvidenceUpload": (
            "/v1/post-approval-room-issue-evidence-uploads/{operationId}/handover",
            "post",
        ),
    }
    paths = document["paths"]
    for operation_id, (path, method) in expected.items():
        operation = paths.get(path, {}).get(method, {})
        roles = (
            ["admin"]
            if operation_id
            in {"closePostApprovalRoomIssueReport", "handoverPostApprovalRoomIssueEvidenceUpload"}
            else ["admin", "maid"]
        )
        if (
            operation.get("operationId") != operation_id
            or operation.get("security") != [{"bearerAuth": []}]
            or operation.get("x-required-roles") != roles
            or operation.get("x-implementation-status") != "deployed"
            or operation.get("x-deployed-release") != "v0.9.0"
            or operation.get("tags") != ["Post-approval Room Issues"]
        ):
            raise RuntimeError("#336 정식 source 등록/권한 계약이 잘못됐습니다: " + operation_id)
        parameters = operation.get("parameters", [])
        if method == "post" and not any(
            p.get("in") == "header"
            and p.get("name") == "Idempotency-Key"
            and p.get("required") is True
            for p in parameters
        ):
            raise RuntimeError("#336 명령 멱등성 계약 누락: " + operation_id)
        for status, response in operation["responses"].items():
            if (
                response.get("headers", {}).get("Cache-Control", {}).get("schema", {}).get("const")
                != "no-store"
            ):
                raise RuntimeError("#336 캐시 금지 계약 누락: " + operation_id)
            if int(status) >= 400 and response.get("content", {}).get("application/json", {}).get(
                "schema"
            ) != {"$ref": "#/components/schemas/ErrorEnvelope"}:
                raise RuntimeError("#336 공통 safe error envelope 누락: " + operation_id)
    draft = paths[base + "/drafts/{clientReportId}"]["get"]["responses"]["200"]["content"][
        "application/json"
    ]["schema"]
    if (
        draft.get("additionalProperties") is not False
        or draft.get("required") != ["source", "draft", "evidence", "reportId"]
        or draft["properties"]["reportId"].get("anyOf")
        != [{"type": "string", "format": "uuid"}, {"type": "null"}]
    ):
        raise RuntimeError("#336 초안 복구 nullable reportId 계약이 잘못됐습니다.")
    upload = paths[expected["uploadPostApprovalRoomIssueEvidence"][0]]["post"]
    headers = [p for p in upload["parameters"] if p["in"] == "header"]
    if [p["name"] for p in headers] != [
        "Idempotency-Key",
        "If-Draft-Revision",
        "If-Evidence-Revision",
        "If-Item-Revision",
    ] or not all(p.get("required") is True and p.get("x-single-header") is True for p in headers):
        raise RuntimeError("#336 증빙 단일 헤더/CAS 계약이 잘못됐습니다.")
    for header, minimum, maximum in zip(
        headers[1:], [1, 0, 0], [9007199254740991, 9007199254740990, 9007199254740990], strict=True
    ):
        if header["schema"].get("pattern") != "^[0-9]+$" or (
            header["schema"].get("x-integer-minimum"),
            header["schema"].get("x-integer-maximum"),
        ) != (minimum, maximum):
            raise RuntimeError("#336 증빙 CAS safe integer 경계가 잘못됐습니다.")
    content = upload["requestBody"]["content"]
    if set(content) != {"image/jpeg", "image/webp", "image/heic", "image/heif"} or not all(
        item["schema"]
        == {"type": "string", "format": "binary", "maxLength": 5242880, "x-max-bytes": 5242880}
        for item in content.values()
    ):
        raise RuntimeError("#336 원본 바이너리 MIME/5MiB 계약이 잘못됐습니다.")
    codes = document["components"]["schemas"]["ErrorCode"]["enum"]
    if (
        len(codes) != 422
        or len(set(codes)) != 422
        or "ROOM_FIXED_MEMO_INVALID" not in codes
        or "ROOM_FIXED_MEMO_FORBIDDEN" not in codes
        or "ROOM_FIXED_MEMO_RESPONSE_INVALID" not in codes
        or not {
            "CLEANING_REVISION_CLOSED",
            "CLEANING_BONUS_UNAVAILABLE",
            "CLEANING_PAY_STALE",
            "CLEANING_PAY_UNCHANGED",
            "CLEANING_PAY_SOURCE_NOT_FOUND",
            "PERFORMER_CORRECTION_FAILED",
            "PERFORMER_CORRECTION_INVALID",
            "PERFORMER_CORRECTION_NOT_FOUND",
            "PERFORMER_CORRECTION_CONFLICT",
            "PERFORMER_CORRECTION_STALE",
            "PAYROLL_ADDITION_INVALID",
            "ROOM_INITIAL_READINESS_INVALID_INPUT",
            "ROOM_INITIAL_READINESS_NOT_ELIGIBLE",
            "ROOM_INITIAL_READINESS_RESPONSE_INVALID",
            "ROOM_FIELD_READINESS_INVALID_INPUT",
            "ROOM_FIELD_READINESS_NOT_ELIGIBLE",
            "ROOM_FIELD_READINESS_BLOCKED",
            "ROOM_FIELD_READINESS_RESPONSE_INVALID",
            "DAY_USE_RESERVATION_REQUIRES_END",
            "DAY_USE_DATE_MISMATCH",
            "PAYROLL_AMOUNT_LIMIT_EXCEEDED",
        }.issubset(codes)
        or "ATTEMPT_SUMMARY_QUERY_FAILED" not in codes
        or not {"INVALID_COMPLAINT_SOURCE_QUERY", "COMPLAINT_SOURCE_NOT_INSPECTED"}.issubset(codes)
        or not {"INVALID_ROOM_IMPORT", "DEVELOPER_ROOM_CATALOG_FAILED"}.issubset(codes)
        or "POST_APPROVAL_ROOM_ISSUE_EVIDENCE_RETRY_REQUIRED" not in codes
        or "AUTH_CONTEXT_UNAVAILABLE" not in codes
        or "AVAILABILITY_APPROVAL_REQUIRED" not in codes
        or "ASSIGNMENT_INSTRUCTION_INVALID" not in codes
        or "CLEANING_TEMPLATE_VERSION_EXHAUSTED" not in codes
        or "ROOM_TYPE_CLEANING_FEE_INVALID" not in codes
        or "ROOM_TYPE_CLEANING_FEE_RESPONSE_INVALID" not in codes
    ):
        raise RuntimeError(
            "#442/#532/#534 공통 safe error code union은 "
            "인증·객실 정정·배정 메모·가능일 승인·객실 일괄 등록·"
            "현장 준비·대실·고정 메모·청소 제출·급여 정정 오류를 포함해 422개여야 합니다."
        )


def check_assignment_instruction_contract(document: dict[str, Any]) -> None:
    schemas = document["components"]["schemas"]
    for path, operation_id, request_name in (
        ("/v1/assignments/drafts", "saveAssignmentDraft", "AssignmentDraftRequest"),
        (
            "/v1/assignments/{cleaningTargetId}/change",
            "changeCleaningAssignmentPrestart",
            "AssignmentPrestartChangeRequest",
        ),
    ):
        operation = document["paths"][path]["post"]
        if (
            operation.get("operationId") != operation_id
            or operation.get("x-required-roles") != ["admin"]
            or operation.get("security") != [{"bearerAuth": []}]
            or operation["requestBody"]["content"]["application/json"]["schema"]
            != {"$ref": "#/components/schemas/" + request_name}
            or not any(
                item.get("name") == "Idempotency-Key"
                and item.get("in") == "header"
                and item.get("required") is True
                for item in operation.get("parameters", [])
            )
        ):
            raise RuntimeError("#534 assignment instruction command authority drift")
        request = schemas[request_name]
        memo = request.get("properties", {}).get("instructionMemo", {})
        if (
            request.get("additionalProperties") is not False
            or "instructionMemo" in request.get("required", [])
            or memo.get("type") != ["string", "null"]
            or memo.get("minLength") != 0
            or memo.get("maxLength") != 500
            or "default" in memo
            or "#534 미배포 후보" not in memo.get("description", "")
        ):
            raise RuntimeError("#534 optional inherit/null-clear instruction contract drift")
    for name in (
        "Assignment",
        "AssignmentCard",
        "AssignmentCommitCandidate",
        "AssignmentCommitBlockedCandidate",
        "AttemptExecution",
    ):
        schema = schemas[name]
        memo = schema.get("properties", {}).get("instructionMemo", {})
        if (
            "instructionMemo" not in schema.get("required", [])
            or memo.get("type") != ["string", "null"]
            or memo.get("minLength") != 1
            or memo.get("maxLength") != 500
            or "default" in memo
            or "#534 미배포 후보" not in memo.get("description", "")
        ):
            raise RuntimeError("#534 exact revision nullable instruction contract drift: " + name)
    if "ASSIGNMENT_INSTRUCTION_INVALID" not in schemas["ErrorCode"]["enum"]:
        raise RuntimeError("#534 assignment instruction error code missing")


def check_assignment_instruction_roundtrip(destination: Path, document: dict[str, Any]) -> None:
    schemas = document["components"]["schemas"]

    def example(schema: dict[str, Any]) -> Any:
        if "$ref" in schema:
            return example(schemas[schema["$ref"].split("/")[-1]])
        if "anyOf" in schema:
            options = schema["anyOf"]
            return example(
                next((item for item in options if item.get("type") == "null"), options[0])
            )
        kind = schema.get("type")
        if kind == "null" or (isinstance(kind, list) and "null" in kind):
            return None
        if "const" in schema:
            return schema["const"]
        if "enum" in schema:
            return schema["enum"][0]
        if kind == "object":
            return {key: example(schema["properties"][key]) for key in schema.get("required", [])}
        if kind == "array":
            return [example(schema["items"]) for _ in range(schema.get("minItems", 0))]
        if kind == "boolean":
            return False
        if kind in ("integer", "number"):
            return schema.get("minimum", 1)
        if kind == "string":
            return {
                "uuid": "10000000-0000-4000-8000-000000000001",
                "date": "2026-10-30",
                "date-time": "2026-10-30T03:00:00+00:00",
            }.get(str(schema.get("format", "")), "synthetic")
        raise RuntimeError("#534 unsupported synthetic read fixture schema")

    model_names = (
        ("assignment", "Assignment"),
        ("assignment_card", "AssignmentCard"),
        ("assignment_commit_candidate", "AssignmentCommitCandidate"),
        ("assignment_commit_blocked_candidate", "AssignmentCommitBlockedCandidate"),
        ("attempt_execution", "AttemptExecution"),
    )
    fixtures = [
        {"module": module, "name": name, "data": example(schemas[name])}
        for module, name in model_names
    ]
    fixture_path = destination / "assignment-instruction-fixtures.json"
    fixture_path.write_text(json.dumps(fixtures, ensure_ascii=False), encoding="utf-8")
    source = """\
import importlib
import json
import sys
from pathlib import Path
from uuid import UUID
sys.path.insert(0, sys.argv[1])
from generated.models.assignment_draft_request import AssignmentDraftRequest
from generated.models.assignment_prestart_change_request import AssignmentPrestartChangeRequest
from generated.api.assignments.save_assignment_draft import _get_kwargs as draft_kwargs
from generated.api.assignments.change_cleaning_assignment_prestart import (
    _get_kwargs as change_kwargs,
)
target = '10000000-0000-4000-8000-000000000001'
draft = {'cleaningTargetId': target, 'maidProfileId': target,
    'sequenceNumber': 1, 'expectedAssignmentVersion': 2}
change = {'expectedCurrentAssignmentId': target, 'maidProfileId': target,
    'sequenceNumber': 1, 'expectedAssignmentVersion': 2, 'reasonCode': 'OPERATIONAL_CHANGE'}
for model, base, url in [(AssignmentDraftRequest, draft, '/v1/assignments/drafts'),
    (AssignmentPrestartChangeRequest, change, f'/v1/assignments/{target}/change')]:
    for update in [{}, {'instructionMemo': None}, {'instructionMemo': ''},
        {'instructionMemo': '142호 수건 5개\\n물캡슐 2개'}]:
        data = {**base, **update}
        parsed = model.from_dict(data)
        if parsed.to_dict() != data:
            raise RuntimeError('#534 generated model collapsed omitted/null/text instruction')
        args = {'body': parsed, 'idempotency_key': 'assignment-instruction-test'}
        kwargs = (draft_kwargs(**args) if model is AssignmentDraftRequest
            else change_kwargs(UUID(target), **args))
        if (kwargs['json'] != data or kwargs['url'] != url or kwargs['method'] != 'post'
            or kwargs['headers'].get('Idempotency-Key') != 'assignment-instruction-test'):
            raise RuntimeError('#534 generated request lost instruction identity or HTTP binding')
for fixture in json.loads(Path(sys.argv[2]).read_text(encoding='utf-8')):
    module = importlib.import_module('generated.models.' + fixture['module'])
    model = getattr(module, fixture['name'])
    for memo in [None, '142호 수건 5개\\n물캡슐 2개']:
        data = {**fixture['data'], 'instructionMemo': memo}
        if model.from_dict(data).to_dict() != data:
            raise RuntimeError('#534 generated read lost nullable memo: ' + fixture['name'])
    missing = {key: value for key, value in data.items() if key != 'instructionMemo'}
    try:
        model.from_dict(missing)
    except KeyError:
        pass
    else:
        raise RuntimeError('#534 generated read invented required memo: ' + fixture['name'])
print('Python assignment instruction codegen: omission/clear/text, revision reads and HTTP PASS')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, str(destination), str(fixture_path)], check=True
    )


def check_room_ready_contract(document: dict[str, Any]) -> None:
    base = "/v1/rooms/{roomId}/ready-correction"
    schemas = document["components"]["schemas"]
    for suffix, operation_id, request_name, result_name, envelope in (
        (
            "/preview",
            "previewRoomReadyCorrection",
            "RoomReadyPreviewRequest",
            "RoomReadyPreview",
            "preview",
        ),
        (
            "",
            "applyRoomReadyCorrection",
            "RoomReadyCorrectionRequest",
            "RoomReadyCorrectionResult",
            "correction",
        ),
    ):
        path = document["paths"].get(base + suffix, {})
        operation = path.get("post", {})
        if set(path) != {"post"} or (
            operation.get("operationId") != operation_id
            or operation.get("x-required-roles") != ["admin"]
            or operation.get("security") != [{"bearerAuth": []}]
            or operation.get("x-release-status") != "candidate"
            or operation.get("x-deployed-release") is not None
        ):
            raise RuntimeError("#532 exact route/admin/candidate contract drift: " + operation_id)
        expected_parameters = [("roomId", "path", True)]
        if not suffix:
            expected_parameters.append(("Idempotency-Key", "header", True))
        if [
            (p.get("name"), p.get("in"), p.get("required")) for p in operation["parameters"]
        ] != expected_parameters:
            raise RuntimeError("#532 exact path/idempotency parameters drift")
        if operation["requestBody"].get("required") is not True or operation["requestBody"][
            "content"
        ]["application/json"]["schema"] != {"$ref": "#/components/schemas/" + request_name}:
            raise RuntimeError("#532 request schema registration drift")
        for response in operation["responses"].values():
            if (
                response.get("headers", {}).get("Cache-Control", {}).get("schema", {}).get("const")
                != "no-store"
            ):
                raise RuntimeError("#532 no-store response contract drift")
        response = operation["responses"]["200"]["content"]["application/json"]["schema"]
        if (
            response.get("additionalProperties") is not False
            or response.get("required") != [envelope]
            or response.get("properties")
            != {envelope: {"$ref": "#/components/schemas/" + result_name}}
        ):
            raise RuntimeError("#532 exact response envelope drift")
    base_fields = {"targetStatus", "reasonCode"}
    proof_fields = {"impactFingerprint", "evaluatedAt", "expiresAt"}
    commit_fields = (
        base_fields
        | proof_fields
        | {
            "expectedRoomVersion",
            "confirmed",
            "acknowledgeNoNewEarnings",
            "confirmPhysicalCandleRemoval",
        }
    )
    for name, fields in (
        ("RoomReadyPreviewRequest", base_fields),
        ("RoomReadyCorrectionRequest", commit_fields),
    ):
        schema = schemas[name]
        if (
            schema.get("additionalProperties") is not False
            or set(schema.get("required", [])) != fields
            or set(schema.get("properties", {})) != fields
        ):
            raise RuntimeError("#532 strict request fields drift: " + name)
        if schema["properties"]["targetStatus"] != {"const": "READY"} or schema["properties"][
            "reasonCode"
        ] != {"const": "ADMIN_ROOM_READY_CORRECTION"}:
            raise RuntimeError("#532 READY intent/reason drift")
    properties = schemas["RoomReadyCorrectionRequest"]["properties"]
    if properties["confirmed"] != {"const": True} or any(
        properties[field].get("type") != "boolean"
        for field in ("acknowledgeNoNewEarnings", "confirmPhysicalCandleRemoval")
    ):
        raise RuntimeError("#532 explicit confirmation/acknowledgement contract drift")
    if (
        properties["expectedRoomVersion"]
        != {"type": "integer", "minimum": 1, "maximum": 9007199254740991}
        or properties["impactFingerprint"].get("pattern") != "^[0-9a-f]{64}$"
        or any(
            properties[field].get("format") != "date-time" for field in ("evaluatedAt", "expiresAt")
        )
    ):
        raise RuntimeError("#532 CAS/fingerprint/timestamp proof drift")
    if (
        "ASSIGNMENT_CHANGE_PENDING"
        not in schemas["RoomReadyPreview"]["properties"]["blockingReasons"]["items"]["enum"]
    ):
        raise RuntimeError("#532 pending assignment change blocker missing")
    expected_codes = {
        "ROOM_READY_CORRECTION_INVALID_INPUT",
        "ROOM_READY_CONFIRMATION_REQUIRED",
        "ROOM_READY_EARNING_ACKNOWLEDGEMENT_REQUIRED",
        "ROOM_READY_CANDLE_CONFIRMATION_REQUIRED",
        "ROOM_READY_PREVIEW_STALE",
        "ROOM_READY_CORRECTION_BLOCKED",
        "ROOM_READY_CORRECTION_LIMIT_EXCEEDED",
        "ROOM_READY_CORRECTION_REQUIRED",
        "ROOM_READY_CORRECTION_RESPONSE_INVALID",
        "CLEANING_DUE_REPLAN_REQUIRED",
    }
    if not expected_codes.issubset(set(schemas["ErrorCode"]["enum"])):
        raise RuntimeError("#532 safe error code missing")


def check_room_ready_roundtrip(destination: Path) -> None:
    source = """\
import sys
from copy import deepcopy
from uuid import UUID
sys.path.insert(0, sys.argv[1])
from generated.models.room_ready_preview_request import RoomReadyPreviewRequest
from generated.models.room_ready_correction_request import RoomReadyCorrectionRequest
from generated.models.room_ready_preview import RoomReadyPreview
from generated.models.room_ready_correction_result import RoomReadyCorrectionResult
from generated.api.rooms.preview_room_ready_correction import _get_kwargs as preview_kwargs
from generated.api.rooms.apply_room_ready_correction import _get_kwargs as commit_kwargs
room = '10000000-0000-4000-8000-000000000142'
target = '20000000-0000-4000-8000-000000000001'
base = {'targetStatus': 'READY', 'reasonCode': 'ADMIN_ROOM_READY_CORRECTION'}
proof = {'impactFingerprint': 'a' * 64, 'evaluatedAt': '2026-10-30T03:00:00.123456+00:00',
    'expiresAt': '2026-10-30T03:05:00.123456+00:00'}
commit = {**base, **proof, 'expectedRoomVersion': 9, 'confirmed': True,
    'acknowledgeNoNewEarnings': True, 'confirmPhysicalCandleRemoval': True}
preview = {'roomId': room, 'targetStatus': 'READY', 'roomStateVersion': 9, 'canApply': False,
    'blockingReasons': ['ASSIGNMENT_CHANGE_PENDING'], 'requiresConfirmation': True,
    'requiresEarningAcknowledgement': True,
    'effects': {'cleaningTargets': [{'cleaningTargetId': target, 'assignmentId': target,
        'attemptId': target, 'attemptStatus': 'submitted', 'hasSubmission': True,
        'fieldCompleted': True}], 'operationBlockIds': [target], 'roomIssueIds': [target],
        'candleCount': 2, 'displayStatusOverride': 'READY'},
    'warnings': ['CANCEL_WITHOUT_NEW_EARNINGS', 'APPROVE_BEFORE_CANCEL_TO_PRESERVE_EARNINGS',
        'PHYSICAL_CANDLE_REMOVAL_REQUIRED'], **proof}
receipt = {'roomId': room, 'targetStatus': 'READY', 'roomStateVersion': 10,
    'recordedAt': '2026-10-30T03:01:00+00:00', 'cancelledCleaningTargetIds': [target],
    'releasedOperationBlockIds': [target], 'resolvedRoomIssueIds': [target], 'candlesCleared': True}
empty = deepcopy(preview)
empty.update(canApply=True, blockingReasons=[], requiresEarningAcknowledgement=False, warnings=[])
empty['effects'].update(cleaningTargets=[], operationBlockIds=[], roomIssueIds=[],
    candleCount=0, displayStatusOverride=None)
for cls, data in [(RoomReadyPreviewRequest, base), (RoomReadyCorrectionRequest, commit),
    (RoomReadyPreview, preview), (RoomReadyPreview, empty), (RoomReadyCorrectionResult, receipt)]:
    if cls.from_dict(data).to_dict() != data:
        raise RuntimeError('#532 generated DTO changed proof/consent/effects: ' + cls.__name__)
for field in commit:
    missing = {key: value for key, value in commit.items() if key != field}
    try:
        RoomReadyCorrectionRequest.from_dict(missing)
    except KeyError:
        pass
    else:
        raise RuntimeError('#532 generated command silently defaults required field: ' + field)
read = preview_kwargs(UUID(room), body=RoomReadyPreviewRequest.from_dict(base))
write = commit_kwargs(UUID(room), body=RoomReadyCorrectionRequest.from_dict(commit),
    idempotency_key='room-ready-codegen-test')
if (read['method'] != 'post' or read['url'] != f'/v1/rooms/{room}/ready-correction/preview'
    or read['json'] != base or 'Idempotency-Key' in read['headers']):
    raise RuntimeError('#532 generated preview URL/body/header drift')
if (write['method'] != 'post' or write['url'] != f'/v1/rooms/{room}/ready-correction'
    or write['json'] != commit
    or write['headers'].get('Idempotency-Key') != 'room-ready-codegen-test'):
    raise RuntimeError('#532 generated commit URL/body/idempotency drift')
print('Python room READY codegen: proof, acknowledgement, effects and HTTP serialization PASS')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, str(destination)], check=True
    )


def check_template_permutation_roundtrip(
    node: str, repository_root: Path, destination: Path
) -> None:
    # Consume the same synthetic fixtures as Fastify/Edge/Ajv/DB, not a second
    # independently maintained Python copy of the canonical roles and fields.
    fixture_result = subprocess.run(  # noqa: S603
        [
            node,
            "--import",
            "tsx",
            "--input-type=module",
            "--eval",
            "import { flatTemplateSlotPermutations } from "
            "'./tests/fixtures/cleaning-template-contract.ts'; "
            "process.stdout.write(JSON.stringify(flatTemplateSlotPermutations()"
            ".map(({name, body}) => ({name, body}))));",
        ],
        cwd=repository_root,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    # Import only the newly generated package in a child process, so a previously
    # imported checked-in client cannot mask generation or round-trip failures.
    # Python codegen does not enforce contains counts; Ajv/DB keep that gate.
    roundtrip_source = """\
import json
import sys

sys.path.insert(0, sys.argv[1])
from generated.models.publish_cleaning_template_request import PublishCleaningTemplateRequest

cases = json.load(sys.stdin)
if len(cases) != 6 or len({case['name'] for case in cases}) != 6:
    raise RuntimeError('Expected six distinct shared v9 permutation fixtures')
orders = set()
for case in cases:
    body = case['body']
    before = json.dumps(body, ensure_ascii=False, sort_keys=True)
    actual = PublishCleaningTemplateRequest.from_dict(body).to_dict()
    expected_order = tuple(slot['slotKey'] for slot in body['slots'])
    actual_order = tuple(slot['slotKey'] for slot in actual['slots'])
    if actual != body or actual_order != expected_order:
        raise RuntimeError('Generated template fields/input array order changed: ' + case['name'])
    if json.dumps(body, ensure_ascii=False, sort_keys=True) != before:
        raise RuntimeError('Generated client mutated shared fixture: ' + case['name'])
    orders.add(actual_order)
if len(orders) != 6:
    raise RuntimeError('Generated client collapsed distinct input array orders')
custom = dict(cases[0]['body'], roomTypeCode='customSuite632')
if PublishCleaningTemplateRequest.from_dict(custom).to_dict() != custom:
    raise RuntimeError('Generated client changed the imported room type code')
print('Python template codegen: six shared permutations preserve every field and input array order')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", roundtrip_source, str(destination)],
        cwd=repository_root,
        input=fixture_result.stdout,
        text=True,
        encoding="utf-8",
        check=True,
    )


def check_photo_operation_roundtrip(node: str, repository_root: Path, destination: Path) -> None:
    fixture_result = subprocess.run(  # noqa: S603
        [
            node,
            "--import",
            "tsx",
            "--input-type=module",
            "--eval",
            "import { photoOperationRetentionCases } from "
            "'./tests/fixtures/photo-operation-retention.ts'; "
            "process.stdout.write(JSON.stringify(photoOperationRetentionCases()));",
        ],
        cwd=repository_root,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    # The generated consumer must retain explicit None, not invent an enum/default.
    # Conditional state validation remains in Ajv/runtime, not this DTO generator.
    source = """\
import json
import sys
sys.path.insert(0, sys.argv[1])
from generated.models.photo_upload_operation import PhotoUploadOperation
from generated.models.photo_upload_response import PhotoUploadResponse
cases = json.load(sys.stdin)
if len(cases) != 8:
    raise RuntimeError('Expected eight actual operation projections')
for case in cases:
    body = case['body']
    if PhotoUploadOperation.from_dict(body).to_dict() != body:
        raise RuntimeError('Operation retention roundtrip failed: ' + case['name'])
    uploaded = dict(body, quotaWarning=False)
    if PhotoUploadResponse.from_dict(uploaded).to_dict() != uploaded:
        raise RuntimeError('Upload retention roundtrip failed: ' + case['name'])
print('Python photo operation codegen: eight state/retention roundtrips PASS')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, str(destination)],
        cwd=repository_root,
        input=fixture_result.stdout,
        text=True,
        encoding="utf-8",
        check=True,
    )


def check_room_type_fee_roundtrip(destination: Path) -> None:
    source = """\
import sys
import httpx
sys.path.insert(0, sys.argv[1])
from generated.client import Client
from generated.api.rooms.set_room_type_cleaning_fee import _parse_response
client = Client(base_url='https://example.invalid')
for status, code in [(400, 'ROOM_TYPE_CLEANING_FEE_INVALID'),
                     (500, 'ROOM_TYPE_CLEANING_FEE_RESPONSE_INVALID')]:
    body = {'error': {'code': code, 'message': 'synthetic'}, 'requestId': 'fee577-test'}
    parsed = _parse_response(client=client, response=httpx.Response(status, json=body))
    if parsed is None or parsed.to_dict() != body:
        raise RuntimeError('#577 generated typed fee error response failed roundtrip')
print('Python room-type fee codegen: actual HTTP400/500 typed error parsing PASS')
"""
    subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, str(destination)], check=True
    )


def main() -> None:
    console_root = Path(__file__).resolve().parents[1]
    repository_root = console_root.parents[1]
    node = shutil.which("node")
    uv = shutil.which("uv")
    if not node or not uv:
        raise RuntimeError("Node.js와 uv 실행 파일이 PATH에 필요합니다.")

    subprocess.run(  # noqa: S603
        [node, "--import", "tsx", "scripts/export-full-openapi.ts"],
        cwd=repository_root,
        check=True,
    )
    source = repository_root / ".tmp" / "full-openapi.json"
    document = json.loads(source.read_text(encoding="utf-8"))
    if document.get("info", {}).get("version") != "0.6.0":
        raise RuntimeError("전체 source OpenAPI version이 0.6.0이 아닙니다.")
    paths = document.get("paths")
    if not isinstance(paths, dict) or len(paths) != 185:
        raise RuntimeError("전체 source OpenAPI path 수가 185개와 다릅니다.")
    methods = {"get", "post", "put", "patch", "delete"}
    operation_count = sum(
        1
        for path_item in paths.values()
        if isinstance(path_item, dict)
        for method in path_item
        if method in methods
    )
    if operation_count != 201:
        raise RuntimeError("전체 source OpenAPI operation 수가 201개와 다릅니다.")
    schemas = document.get("components", {}).get("schemas", {})
    for action, command, role, model in (
        ("revisions", "reviseCompletedCleaning", "maid", "CleaningRevisionRequest"),
        ("pay-adjustments", "adjustCleaningSubmissionPay", "admin", "CleaningPayRequest"),
    ):
        endpoint = paths.get(f"/v1/cleaning-history/{{submissionId}}/{action}", {}).get("post", {})
        request = endpoint.get("requestBody", {}).get("content", {}).get("application/json", {})
        if (
            endpoint.get("operationId") != command
            or endpoint.get("x-required-roles") != [role]
            or request.get("schema", {}).get("$ref") != f"#/components/schemas/{model}"
            or schemas.get(model, {}).get("additionalProperties") is not False
            or "409" not in endpoint.get("responses", {})
        ):
            raise RuntimeError(f"#716 청소 이력 명령 계약 누락 또는 불일치 {action}")
    for action, method, operation in (
        ("template", "get", "downloadDeveloperRoomCatalogImportTemplate"),
        ("preview", "post", "previewDeveloperRoomCatalogImport"),
        ("apply", "post", "applyDeveloperRoomCatalogImport"),
    ):
        import_path = f"/v1/developer/room-catalog/import/{action}"
        if paths.get(import_path, {}).get(method, {}).get("operationId") != operation:
            raise RuntimeError(f"객실 일괄 등록 계약 누락: {method} {import_path}")
    room_number = schemas["DeveloperRoomCreateRequest"]["properties"]["roomNumber"]
    if room_number.get("type") != "string" or room_number.get("pattern") != "^[0-9]{1,4}$":
        raise RuntimeError("신규 호실 번호는 1~4자리 숫자 문자열이어야 합니다.")
    check_post_approval_contract(document)
    check_room_ready_contract(document)
    check_assignment_instruction_contract(document)
    discovery_fields = [
        "attemptId",
        "assignmentId",
        "assignmentRevision",
        "executionVersion",
        "status",
        "kind",
        "allowedActions",
        "issuedAt",
        "expiresAt",
    ]
    discovery_item = schemas.get("LimitedAttemptDiscoveryItem", {})
    discovery = schemas.get("LimitedAttemptDiscovery", {})
    if (
        discovery_item.get("required") != discovery_fields
        or list(discovery_item.get("properties", {})) != discovery_fields
        or discovery_item.get("additionalProperties") is not False
        or discovery.get("required") != ["profileStatus", "evaluatedAt", "items"]
        or discovery.get("additionalProperties") is not False
        or discovery.get("properties", {}).get("items", {}).get("maxItems") != 1000
    ):
        raise RuntimeError("기존 세션 제한 조회의 정확 9필드/1000건 계약이 잘못됐습니다.")
    discovery_operation = paths.get("/v1/limited/attempts", {}).get("get", {})
    if (
        discovery_operation.get("operationId") != "listLimitedAttempts"
        or discovery_operation.get("x-required-roles") != ["maid"]
        or discovery_operation.get("security") != [{"bearerAuth": []}]
        or discovery_operation.get("parameters")
        or discovery_operation.get("responses", {})
        .get("200", {})
        .get("headers", {})
        .get("Cache-Control", {})
        .get("schema", {})
        .get("const")
        != "no-store"
    ):
        raise RuntimeError("기존 세션 제한 조회의 인증/no-store/무 query 계약이 누락됐습니다.")
    adjustment_book = schemas.get("PayrollAdjustmentBook", {})
    book_fields = ["maidProfileId", "weekStart", "currentBookVersion"]
    if (
        adjustment_book.get("required") != book_fields
        or list(adjustment_book.get("properties", {})) != book_fields
        or adjustment_book.get("additionalProperties") is not False
        or adjustment_book.get("properties", {}).get("currentBookVersion", {}).get("type")
        != "integer"
        or adjustment_book.get("properties", {}).get("currentBookVersion", {}).get("minimum") != 0
        or adjustment_book.get("properties", {}).get("currentBookVersion", {}).get("maximum")
        != 9007199254740991
    ):
        raise RuntimeError("최신 주급 조정 원장의 필수 필드/safe integer 계약이 잘못됐습니다.")
    book_operation = paths.get("/v1/payroll/adjustment-book", {}).get("get", {})
    if (
        book_operation.get("operationId") != "getPayrollAdjustmentBook"
        or book_operation.get("x-required-roles") != ["admin"]
        or [
            (parameter.get("name"), parameter.get("in"), parameter.get("required"))
            for parameter in book_operation.get("parameters", [])
        ]
        != [("maidProfileId", "query", True), ("weekStart", "query", True)]
    ):
        raise RuntimeError("최신 주급 조정 원장의 관리자 조회/query 계약이 누락됐습니다.")
    menu = (
        schemas.get("CheckoutIncidentListItem", {})
        .get("properties", {})
        .get("allowedDecisions", {})
    )
    if [item.get("enum") for item in menu.get("prefixItems", [])] != [
        ["EXTEND_CHECKOUT"],
        ["CONFIRM_DEPARTED"],
        ["FALSE_REPORT"],
    ]:
        raise RuntimeError("미퇴실 목록 결정 메뉴 순서의 머신 계약이 누락됐습니다.")
    audit_event_types = schemas.get("DeveloperAuditEventType", {}).get("enum")
    if (
        not isinstance(audit_event_types, list)
        or len(audit_event_types) != 75
        or len(set(audit_event_types)) != 75
    ):
        raise RuntimeError("developer 감사 이벤트 OpenAPI inventory가 75종이 아닙니다.")
    legacy_list = schemas.get("ReservationListEnvelope", {})
    range_page = schemas.get("ReservationRangePageEnvelope", {})
    legacy_reservations = legacy_list.get("properties", {}).get("reservations", {})
    range_reservations = range_page.get("properties", {}).get("reservations", {})
    if "maxItems" in legacy_reservations:
        raise RuntimeError("legacy 예약 목록에 range page 크기 제한이 적용됐습니다.")
    if range_reservations.get("maxItems") != 50:
        raise RuntimeError("예약 범위 page의 50건 제한이 누락됐습니다.")
    if range_page.get("required") != ["reservations", "nextCursor", "serverTime"]:
        raise RuntimeError("예약 범위 page의 필수 envelope 필드가 올바르지 않습니다.")
    with tempfile.TemporaryDirectory(prefix="business-openapi-codegen-") as temporary:
        destination = Path(temporary) / "generated-project"
        subprocess.run(  # noqa: S603
            [
                uv,
                "run",
                "--python",
                "3.12",
                "openapi-python-client",
                "generate",
                "--path",
                str(source),
                "--config",
                str(console_root / "openapi-python-client.yaml"),
                "--output-path",
                str(destination),
                "--overwrite",
            ],
            cwd=console_root,
            check=True,
        )
        package = destination / "generated"
        required = [
            package / "api" / "developer" / "get_developer_reset_preview.py",
            package / "models" / "developer_reset_preview.py",
            package / "models" / "developer_reset_row_impact.py",
            package / "models" / "developer_operation_gates_type_0.py",
            package / "models" / "developer_reset_template_evidence.py",
            package / "models" / "developer_reset_candidate_impact.py",
            package / "api" / "photos" / "get_photo_thumbnail.py",
            package / "api" / "photos" / "admit_attempt_photo_collection_batch.py",
            package / "models" / "photo_upload_batch_admission.py",
            *[
                package / "api" / "post_approval_room_issues" / (name + ".py")
                for name in [
                    "get_post_approval_room_issue_source",
                    "save_post_approval_room_issue_draft",
                    "get_post_approval_room_issue_draft",
                    "list_post_approval_room_issue_reports",
                    "finalize_post_approval_room_issue_report",
                    "get_post_approval_room_issue_report",
                    "close_post_approval_room_issue_report",
                    "get_post_approval_room_issue_evidence_upload",
                    "handover_post_approval_room_issue_evidence_upload",
                ]
            ],
            package / "api" / "rooms" / "list_room_reports.py",
            package / "models" / "room_reports_envelope.py",
            package / "models" / "registered_room_report.py",
            package / "models" / "registered_report_evidence.py",
            package / "api" / "rooms" / "list_room_candles.py",
            package / "models" / "room_candle_item.py",
            package / "models" / "room_candle_page.py",
            package / "api" / "attempts" / "list_limited_attempts.py",
            package / "api" / "attempts" / "get_limited_attempt.py",
            package / "api" / "attempts" / "complete_limited_field_work.py",
            package / "models" / "limited_attempt_discovery.py",
            package / "models" / "limited_attempt_discovery_item.py",
            package / "api" / "assignments" / "list_assignments.py",
            package / "api" / "assignments" / "get_assignment_history.py",
            package / "models" / "assignment_card.py",
            package / "models" / "assignment_schedule_snapshot.py",
            package / "models" / "assignment_current_departure.py",
            package / "models" / "assignment_preview_diagnostics.py",
            package / "models" / "assignment_preview_remaining_target.py",
            package / "api" / "reservations" / "list_reservations.py",
            package / "api" / "reservations" / "preview_reservation_bookability.py",
            package / "models" / "reservation_list_envelope.py",
            package / "models" / "reservation_range_page_envelope.py",
            package / "models" / "reservation_bookability_standard_preview_request.py",
            package / "models" / "reservation_bookability_long_stay_preview_request.py",
            package / "models" / "reservation_standard_create_request.py",
            package / "models" / "reservation_long_stay_create_request.py",
            package / "models" / "reservation_standard_change_request.py",
            package / "models" / "reservation_long_stay_change_request.py",
            package / "models" / "reservation_bookability_candidate.py",
            package / "models" / "reservation_bookability_preview.py",
            package / "models" / "reservation_bookability_preview_envelope.py",
            package / "api" / "reservations" / "preview_reservation_room_move.py",
            package / "api" / "reservations" / "commit_reservation_room_move.py",
            package / "models" / "reservation_room_move_preview_request.py",
            package / "models" / "reservation_room_move_commit_request.py",
            package / "models" / "reservation_room_move_preview.py",
            package / "models" / "reservation_room_move_result.py",
            package / "models" / "reservation_room_move_stay.py",
            package / "models" / "reservation_room_move_segment.py",
            package / "api" / "cleaning_templates" / "list_cleaning_templates.py",
            package / "api" / "cleaning_templates" / "publish_cleaning_template.py",
            package / "api" / "cleaning_history" / "list_cleaning_history.py",
            package / "models" / "cleaning_history_item.py",
            package / "models" / "cleaning_history_page.py",
            package / "models" / "cleaning_template_catalog.py",
            package / "models" / "cleaning_template_room_type_state.py",
            package / "models" / "cleaning_template_slot.py",
            package / "models" / "publish_cleaning_template_request.py",
            package / "models" / "published_cleaning_template.py",
            package / "api" / "checkout_incidents" / "report_checkout_not_completed.py",
            package / "api" / "checkout_incidents" / "get_checkout_incident.py",
            package / "api" / "checkout_incidents" / "list_checkout_incidents.py",
            package / "models" / "checkout_incident_list_item.py",
            package / "models" / "checkout_incident_list_envelope.py",
            package / "api" / "checkout_incidents" / "decide_checkout_incident.py",
            package / "models" / "checkout_incident.py",
            package / "models" / "checkout_incident_decision.py",
            package / "models" / "checkout_incident_decision_request.py",
            package / "models" / "checkout_incident_envelope.py",
            package / "models" / "checkout_incident_reassignment.py",
            package / "models" / "checkout_incident_report_request.py",
            package / "api" / "push_subscriptions" / "register_web_push_subscription.py",
            package / "api" / "push_subscriptions" / "retire_web_push_subscription.py",
            package / "api" / "push_subscriptions" / "get_web_push_subscription_config.py",
            package / "models" / "web_push_subscription.py",
            package / "models" / "web_push_subscription_envelope.py",
            package / "models" / "web_push_subscription_register_request.py",
            package / "models" / "web_push_subscription_retire_request.py",
            package / "api" / "notifications" / "list_notifications.py",
            package / "api" / "notifications" / "mark_notification_read.py",
            package / "models" / "notification.py",
            package / "models" / "notification_envelope.py",
            package / "models" / "notification_list_envelope.py",
            package / "api" / "payroll" / "list_payroll_cycles.py",
            package / "api" / "payroll" / "get_payroll_cycle.py",
            package / "api" / "payroll" / "list_payroll_entries.py",
            package / "api" / "payroll" / "get_payroll_adjustment_book.py",
            package / "api" / "payroll" / "list_payroll_work_details.py",
            package / "api" / "payroll" / "get_payroll_remittance_marker.py",
            package / "api" / "payroll" / "list_payroll_remittance_markers.py",
            package / "models" / "payroll_remittance_batch.py",
            package / "api" / "payroll" / "set_payroll_remittance_marker.py",
            package / "api" / "payroll" / "reconfirm_payroll_remittance_marker.py",
            package / "api" / "payroll" / "list_payroll_remittance_marker_history.py",
            package / "models" / "payroll_remittance_marker.py",
            package / "models" / "payroll_remittance_basis.py",
            package / "models" / "payroll_remittance_set_input.py",
            package / "models" / "payroll_remittance_reconfirm_input.py",
            package / "models" / "payroll_remittance_history_event.py",
            package / "models" / "payroll_remittance_history.py",
            package / "models" / "payroll_work_details_envelope.py",
            package / "models" / "payroll_work_summary.py",
            package / "models" / "payroll_work_earning.py",
            package / "models" / "payroll_work_workflow.py",
            package / "models" / "payroll_adjustment_book.py",
            package / "models" / "payroll_adjustment_book_envelope.py",
            package / "api" / "payroll" / "start_payroll_cycle.py",
            package / "api" / "payroll" / "record_payroll_correction.py",
            package / "api" / "payroll" / "reverse_payroll_source.py",
            package / "api" / "payroll" / "carry_forward_payroll_cycle.py",
            package / "api" / "payroll" / "carry_late_payroll_earning.py",
            package / "api" / "payroll" / "record_payroll_payment_check.py",
            package / "api" / "payroll" / "record_payroll_payment_paid.py",
            package / "api" / "payroll" / "reopen_payroll_payment_attempt.py",
            package / "models" / "payroll_cycle.py",
            package / "models" / "payroll_item.py",
            package / "models" / "payroll_late_earning.py",
            package / "models" / "payroll_entries_envelope.py",
            package / "models" / "payroll_start_request.py",
            package / "models" / "payroll_status.py",
            package / "models" / "payroll_adjustment.py",
            package / "models" / "payroll_adjustment_entry.py",
            package / "models" / "payroll_adjustment_reason.py",
            package / "models" / "payroll_earning_correction_request.py",
            package / "models" / "payroll_adjustment_correction_request.py",
            package / "models" / "payroll_earning_reversal_request.py",
            package / "models" / "payroll_adjustment_reversal_request.py",
            package / "models" / "payroll_late_carry_request.py",
            package / "models" / "payroll_payment_check_request.py",
            package / "models" / "payroll_payment_paid_request.py",
            package / "models" / "payroll_payment_reopen_request.py",
            package / "models" / "payroll_payment_result.py",
            package / "models" / "payroll_payment_result_envelope.py",
            package / "api" / "complaints" / "list_complaints.py",
            package / "api" / "complaints" / "create_complaint.py",
            package / "api" / "complaints" / "create_manual_maid_penalty.py",
            package / "api" / "complaints" / "get_complaint.py",
            package / "api" / "complaints" / "list_complaint_history.py",
            package / "api" / "complaints" / "start_complaint_review.py",
            package / "api" / "complaints" / "decide_complaint.py",
            package / "api" / "complaints" / "respond_complaint.py",
            package / "api" / "complaints" / "correct_complaint_decision.py",
            package / "api" / "complaints" / "close_complaint.py",
            package / "api" / "complaints" / "materialize_complaint_rework.py",
            package / "models" / "complaint.py",
            package / "models" / "complaint_decision.py",
            package / "models" / "complaint_history_event.py",
            package / "models" / "complaint_maid_response.py",
            package / "models" / "complaint_rework_decision_type_0.py",
            package / "models" / "complaint_rework_decision_type_1.py",
            package / "models" / "complaint_rework_decision_type_2.py",
            package / "models" / "complaint_rework_request.py",
            package / "models" / "complaint_rework_envelope.py",
            package / "models" / "complaint_rework_envelope_assignment.py",
            package / "api" / "rooms" / "prepare_room_pin_change.py",
            package / "api" / "rooms" / "confirm_room_pin_change.py",
            package / "api" / "rooms" / "rollback_room_pin_change.py",
            package / "api" / "rooms" / "reveal_room_pin.py",
            package / "api" / "rooms" / "confirm_generated_room_pin.py",
            package / "api" / "rooms" / "get_room_pin_sheet_sync_status.py",
            package / "api" / "rooms" / "request_room_pin_sheet_full_resync.py",
            package / "api" / "rooms" / "list_room_events.py",
            package / "models" / "room_event.py",
            package / "models" / "room_event_category.py",
            package / "models" / "room_event_source.py",
            package / "models" / "room_event_summary.py",
            package / "models" / "room_event_type.py",
            package / "models" / "room_events_envelope.py",
            package / "models" / "room_pin_change_prepare_request.py",
            package / "models" / "room_pin_reveal.py",
            package / "models" / "generated_room_pin_confirm_request.py",
            package / "models" / "generated_room_pin_confirmation.py",
            package / "models" / "generated_room_pin_confirmation_envelope.py",
            package / "models" / "room_pin_sheet_operator_status.py",
            package / "models" / "room_pin_sheet_full_resync_request.py",
            package / "models" / "room_pin_sheet_full_resync_accepted.py",
            package / "api" / "developer" / "get_developer_room_catalog.py",
            package / "api" / "developer" / "preview_developer_room_type_capacity.py",
            package / "api" / "developer" / "change_developer_room_type_capacity.py",
            package / "api" / "developer" / "create_developer_room.py",
            package / "api" / "developer" / "preview_developer_room_deactivation.py",
            package / "api" / "developer" / "deactivate_developer_room.py",
            package / "models" / "developer_room_catalog.py",
            package / "models" / "developer_room_catalog_item.py",
            package / "models" / "developer_room_catalog_summary.py",
            package / "models" / "developer_room_type_catalog_item.py",
            package / "models" / "developer_room_type_capacity_preview_request.py",
            package / "models" / "developer_room_type_capacity_change_request.py",
            package / "models" / "developer_room_type_capacity_preview.py",
            package / "models" / "developer_room_type_capacity_change.py",
            package / "models" / "developer_room_create_request.py",
            package / "models" / "developer_room_deactivation_preview_request.py",
            package / "models" / "developer_room_deactivation_request.py",
            package / "models" / "developer_room_deactivation_preview.py",
            package / "models" / "developer_room_mutation_result.py",
            package / "models" / "developer_audit_event_type.py",
            package / "models" / "developer_audit_event_summary.py",
            package / "api" / "assignments" / "cancel_unavailable_cleaning_assignment.py",
            package / "models" / "assignment_unavailability_cancellation_request.py",
            package / "models" / "assignment_unavailability_cancellation.py",
        ]
        missing = [str(path.relative_to(destination)) for path in required if not path.is_file()]
        if missing:
            raise RuntimeError(f"업무 Python codegen 결과가 누락됐습니다: {', '.join(missing)}")
        for model_name, fields in (
            ("limited_attempt_discovery", ("profile_status", "evaluated_at", "items")),
            (
                "limited_attempt_discovery_item",
                (
                    "attempt_id",
                    "assignment_id",
                    "assignment_revision",
                    "execution_version",
                    "status",
                    "kind",
                    "allowed_actions",
                    "issued_at",
                    "expires_at",
                ),
            ),
        ):
            model = (package / "models" / f"{model_name}.py").read_text(encoding="utf-8")
            for field in fields:
                declaration = re.search(rf"^\s+{field}:\s+([^\r\n=]+)", model, re.MULTILINE)
                if declaration is None or "Unset" in declaration.group(1):
                    raise RuntimeError(f"제한 조회 codegen 필수 필드 누락: {model_name}.{field}")
            for forbidden in (
                "session_id:",
                "session_digest:",
                "capability_id:",
                "room_id:",
                "room_number:",
                "pin:",
                "guest_name:",
                "request_hash:",
            ):
                if re.search(rf"^\s+{re.escape(forbidden)}", model, re.MULTILINE):
                    raise RuntimeError(f"제한 조회 codegen 비공개 필드 노출: {forbidden}")
        discovery_api = (package / "api" / "attempts" / "list_limited_attempts.py").read_text(
            encoding="utf-8"
        )
        if '"/v1/limited/attempts"' not in discovery_api:
            raise RuntimeError("기존 세션 제한 조회 codegen 정확한 URL이 누락됐습니다.")
        for forbidden in ("session_id:", "limit:", "cursor:", "attempt_id:"):
            if re.search(rf"^\s+{re.escape(forbidden)}", discovery_api, re.MULTILINE):
                raise RuntimeError(f"제한 조회 codegen 임의 scope/query 노출: {forbidden}")
        template_request = (package / "models" / "publish_cleaning_template_request.py").read_text(
            encoding="utf-8"
        )
        for field in (
            "room_type_code: str",
            'cleaning_kind: Literal["checkout"]',
            "expected_version: int",
            "slots: list[",
        ):
            if field not in template_request:
                raise RuntimeError(f"사진 템플릿 게시 codegen 필드가 누락됐습니다: {field}")
        check_template_permutation_roundtrip(node, repository_root, destination)
        check_complaint_create_roundtrip(destination)
        check_cleaning_history_roundtrip(destination)
        check_performer_correction_roundtrip(destination)
        check_manual_payroll_addition_roundtrip(destination)
        check_reset_preview_roundtrip(repository_root, destination)
        check_room_type_fee_roundtrip(destination)
        check_room_ready_roundtrip(destination)
        check_assignment_instruction_roundtrip(destination, document)
        batch_roundtrip = """
import sys
from datetime import date
from uuid import UUID
import httpx
sys.path.insert(0, sys.argv[1])
from generated.api.payroll.list_payroll_remittance_markers import _get_kwargs
ids = [UUID('c1000000-0000-4000-8000-000000000003'),
       UUID('c1000000-0000-4000-8000-000000000004')]
kwargs = _get_kwargs(maid_profile_ids=','.join(map(str, ids)), week_start=date(2026, 9, 21))
params = httpx.QueryParams(kwargs['params'])
if params.get_list('maidProfileIds') != [','.join(map(str, ids))]:
    raise RuntimeError('Generated batch client must send one CSV query, not repeated keys')
print('Python remittance batch codegen CSV serialization PASS')
"""
        subprocess.run(  # noqa: S603
            [sys.executable, "-c", batch_roundtrip, str(destination)],
            cwd=repository_root,
            check=True,
        )
        check_photo_operation_roundtrip(node, repository_root, destination)
        for book_model_name, book_expected_fields in (
            (
                "payroll_adjustment_book",
                {
                    "maid_profile_id": "UUID",
                    "week_start": "datetime.date",
                    "current_book_version": "int",
                },
            ),
            ("payroll_adjustment_book_envelope", {"adjustment_book": "PayrollAdjustmentBook"}),
        ):
            model = (package / "models" / f"{book_model_name}.py").read_text(encoding="utf-8")
            for field, expected_type in book_expected_fields.items():
                declaration = re.search(rf"^\s+{field}:\s+([^\r\n=]+)", model, re.MULTILINE)
                if declaration is None or declaration.group(1).strip() != expected_type:
                    raise RuntimeError(f"주급 조정 원장 codegen 필수 타입 불일치: {field}")
            for forbidden in ("session_id:", "book_id:", "book_version:", "pin:", "request_hash:"):
                if re.search(rf"^\s+{re.escape(forbidden)}", model, re.MULTILINE):
                    raise RuntimeError(f"주급 조정 원장 codegen 비공개 필드 노출: {forbidden}")
        book_api = (package / "api" / "payroll" / "get_payroll_adjustment_book.py").read_text(
            encoding="utf-8"
        )
        for field in ("maid_profile_id: UUID", "week_start: datetime.date"):
            if field not in book_api or f"{field} | Unset" in book_api:
                raise RuntimeError(f"주급 조정 원장 codegen 필수 query 불일치: {field}")
        if '"/v1/payroll/adjustment-book"' not in book_api:
            raise RuntimeError("주급 조정 원장 codegen 정확한 조회 URL이 누락됐습니다.")
        work_api = (package / "api" / "payroll" / "list_payroll_work_details.py").read_text(
            encoding="utf-8"
        )
        for field in ("maid_profile_id: UUID", "week_start: datetime.date", "kind:"):
            if field not in work_api:
                raise RuntimeError(f"주급 산출 상세 codegen 필수 query가 누락됐습니다: {field}")
        if '"/v1/payroll/work-details"' not in work_api:
            raise RuntimeError("주급 산출 상세 codegen 정확한 URL이 누락됐습니다.")
        for model_name, required_fields in (
            (
                "payroll_work_details_envelope",
                ("week_start", "maid_profile_id", "kind", "summary", "entries", "next_cursor"),
            ),
            (
                "payroll_work_earning",
                (
                    "earning_id",
                    "earned_on",
                    "base_amount",
                    "bomb_room_bonus",
                    "total_amount",
                    "room_number",
                    "room_type_code",
                    "room_type_name",
                ),
            ),
            (
                "payroll_work_workflow",
                (
                    "earning_id",
                    "base_amount",
                    "bomb_room_bonus",
                    "total_amount",
                    "expected_base_contribution_amount",
                    "expected_bomb_contribution_amount",
                    "pending_contribution_amount",
                    "included_in_pending_count",
                ),
            ),
            (
                "payroll_work_summary",
                (
                    "cycle_id",
                    "cycle_status",
                    "cycle_version",
                    "accrual_amount",
                    "expected_amount",
                    "pending_amount",
                    "locked_amount",
                    "offset_settled",
                    "payable_amount",
                ),
            ),
        ):
            model = (package / "models" / f"{model_name}.py").read_text(encoding="utf-8")
            for field in required_fields:
                declaration = re.search(rf"^\s+{field}:\s+([^\r\n=]+)", model, re.MULTILINE)
                if declaration is None or "Unset" in declaration.group(1):
                    raise RuntimeError(
                        f"주급 산출 상세 required nullable codegen 필드 불일치: {field}"
                    )
        # #328 required nullable fields must not become optional Unset fields
        # or lose the distinct plan/current types during actual client generation.
        for model_name, expected_fields in (
            (
                "assignment_card",
                {
                    "schedule_snapshot": {"AssignmentScheduleSnapshot", "None"},
                    "current_departure": {"AssignmentCurrentDeparture", "None"},
                },
            ),
            (
                "assignment_schedule_snapshot",
                {
                    "captured_at": {"datetime.datetime"},
                    "schedule_revision": {"int"},
                    "schedule_reason_code": {"str"},
                    "source_reservation_version": {"int", "None"},
                    "planned_checkout_at": {"datetime.datetime", "None"},
                    "actual_checkout_at": {"datetime.datetime", "None"},
                    "planned_room_departure_at": {"datetime.datetime", "None"},
                    "actual_room_departure_at": {"datetime.datetime", "None"},
                    "next_check_in_at": {"datetime.datetime", "None"},
                    "next_room_arrival_at": {"datetime.datetime", "None"},
                    "is_early_check_in": {"bool", "None"},
                    "is_late_checkout": {"bool", "None"},
                    "is_schedule_updated": {"bool"},
                },
            ),
            (
                "assignment_current_departure",
                {
                    "evaluated_at": {"datetime.datetime"},
                    "actual_checkout_at": {"datetime.datetime", "None"},
                    "actual_room_departure_at": {"datetime.datetime", "None"},
                },
            ),
        ):
            generated_model = (package / "models" / f"{model_name}.py").read_text(encoding="utf-8")
            for field, expected_types in expected_fields.items():
                declaration = re.search(
                    rf"^\s+{field}:\s+([^\r\n=]+)", generated_model, re.MULTILINE
                )
                if (
                    declaration is None
                    or {part.strip() for part in declaration.group(1).split("|")} != expected_types
                ):
                    raise RuntimeError(f"배정 일정 codegen 필수 nullable 타입 불일치: {field}")
        incident_item = (package / "models" / "checkout_incident_list_item.py").read_text(
            encoding="utf-8"
        )
        for field in (
            "incident_id: UUID",
            "room_id: UUID",
            "room_number: str",
            "cleaning_target_id: UUID",
            "assignment_id: UUID",
            "attempt_id: UUID",
            "reported_at: datetime.datetime",
            "service_date: datetime.date",
            "status:",
            "allowed_decisions:",
        ):
            if field not in incident_item:
                raise RuntimeError(f"미퇴실 목록 codegen 필수 필드 누락: {field}")
        for field in ("reservation_id:", "reported_by:", "version:", "impact_fingerprint:"):
            if field in incident_item:
                raise RuntimeError(f"미퇴실 목록 codegen에 상세 전용 필드 노출: {field}")
        incident_envelope = (package / "models" / "checkout_incident_list_envelope.py").read_text(
            encoding="utf-8"
        )
        if (
            "items: list[CheckoutIncidentListItem]" not in incident_envelope
            or "next_cursor: None | str" not in incident_envelope
        ):
            raise RuntimeError("미퇴실 목록 codegen의 필수 items/nullable cursor 불일치")
        incident_api = (
            package / "api" / "checkout_incidents" / "list_checkout_incidents.py"
        ).read_text(encoding="utf-8")
        for field in ("room_id:", "cleaning_target_id:", "service_date:", "limit:", "cursor:"):
            if field not in incident_api:
                raise RuntimeError(f"미퇴실 목록 codegen query 필드 누락: {field}")
        room_event_model = (package / "models" / "room_event.py").read_text(encoding="utf-8")
        for field in (
            "event_key: str",
            "category: RoomEventCategory",
            "actor_profile_id: None | UUID",
            "actor_display_name: None | str",
            "entity_id: UUID",
        ):
            if field not in room_event_model:
                raise RuntimeError(f"객실 이벤트 codegen 필드가 누락됐습니다: {field}")
        room_event_api = (package / "api" / "rooms" / "list_room_events.py").read_text(
            encoding="utf-8"
        )
        if 'limit: str | Unset = "30"' not in room_event_api:
            raise RuntimeError("객실 이벤트 limit의 canonical decimal codegen 계약이 누락됐습니다.")
        prepare_model = (package / "models" / "room_pin_change_prepare_request.py").read_text(
            encoding="utf-8"
        )
        reveal_model = (package / "models" / "room_pin_reveal.py").read_text(encoding="utf-8")
        if "pin_digits: str" not in prepare_model or '"pinDigits": pin_digits' not in prepare_model:
            raise RuntimeError("PIN prepare codegen request에 pinDigits가 누락됐습니다.")
        if "credential: str" not in reveal_model or '"credential": credential' not in reveal_model:
            raise RuntimeError("PIN reveal codegen response에 credential이 누락됐습니다.")
        for operation in ("export_room_pins", "preview_room_pin_import", "apply_room_pin_import"):
            api = package / "api" / "rooms" / f"{operation}.py"
            if not api.is_file() or "sync_detailed" not in api.read_text(encoding="utf-8"):
                raise RuntimeError(f"PIN transfer codegen API 누락: {operation}")
        export_api = (package / "api" / "rooms" / "export_room_pins.py").read_text(encoding="utf-8")
        if (
            "response.status_code == 200" not in export_api
            or "BytesIO(response.content)" not in export_api
        ):
            raise RuntimeError("PIN Excel codegen이 200 바이너리 응답을 누락했습니다.")
        room_move_preview_path = package / "models" / "reservation_room_move_preview.py"
        room_move_preview_model = room_move_preview_path.read_text(encoding="utf-8")
        room_move_result_model = (package / "models" / "reservation_room_move_result.py").read_text(
            encoding="utf-8"
        )
        for field in (
            "stay_id: UUID",
            "stay_version: int",
            "source_segment_id: UUID",
            "source_segment_version: int",
        ):
            if field not in room_move_preview_model:
                raise RuntimeError(f"객실 변경 preview codegen 필드가 누락됐습니다: {field}")
        for field in (
            "stay: ReservationRoomMoveStay | Unset",
            "segments: list[ReservationRoomMoveSegment] | Unset",
            "source_cleaning_target_id: UUID | Unset",
            "pin_access_ends_at: datetime.datetime | Unset",
        ):
            if field not in room_move_result_model:
                raise RuntimeError(f"투숙 중 객실 변경 result codegen 필드가 누락됐습니다: {field}")
        bookability_candidate = (
            package / "models" / "reservation_bookability_candidate.py"
        ).read_text(encoding="utf-8")
        standard_bookability_request = (
            package / "models" / "reservation_bookability_standard_preview_request.py"
        ).read_text(encoding="utf-8")
        long_stay_bookability_request = (
            package / "models" / "reservation_bookability_long_stay_preview_request.py"
        ).read_text(encoding="utf-8")
        if 'reservation_type: Literal["standard"]' not in standard_bookability_request:
            raise RuntimeError("예약 가능성 standard request의 reservationType이 누락됐습니다.")
        if "check_out_at: datetime.datetime" not in standard_bookability_request:
            raise RuntimeError("예약 가능성 standard request의 필수 checkout이 누락됐습니다.")
        if 'reservation_type: Literal["long_stay"]' not in long_stay_bookability_request:
            raise RuntimeError("예약 가능성 long-stay request의 reservationType이 누락됐습니다.")
        if "check_out_at: datetime.datetime | None" not in long_stay_bookability_request:
            raise RuntimeError("예약 가능성 long-stay request의 nullable checkout이 누락됐습니다.")
        for request_model in (standard_bookability_request, long_stay_bookability_request):
            if "check_in_at: datetime.datetime" not in request_model:
                raise RuntimeError("예약 가능성 request의 checkInAt이 누락됐습니다.")
            guest_count = re.search(r"^\s+guest_count:\s+([^\r\n=]+)", request_model, re.MULTILINE)
            if guest_count is None or {
                part.strip() for part in guest_count.group(1).split("|")
            } != {"int", "None", "Unset"}:
                raise RuntimeError(
                    "예약 가능성 request의 guestCount가 optional nullable 계약이 아닙니다."
                )
            if "room_type_ids: list[UUID] | Unset" not in request_model:
                raise RuntimeError("예약 가능성 request의 optional roomTypeIds가 누락됐습니다.")
            if not all(
                token in request_model
                for token in ("exclude_reservation_id:", "UUID", "None", "Unset")
            ):
                raise RuntimeError(
                    "예약 가능성 request의 nullable excludeReservationId가 누락됐습니다."
                )
        for field in (
            "room_id: UUID",
            "room_number: str",
            "room_type_id: UUID",
            "room_state_version: int",
            "interval_bookable: bool",
            "check_in_ready: bool",
            "reason_codes: list[ReservationBookabilityReasonCode]",
            "evaluated_at: datetime.datetime",
        ):
            if field not in bookability_candidate:
                raise RuntimeError(f"예약 가능성 candidate codegen 필드가 누락됐습니다: {field}")
        reservation_list = (package / "models" / "reservation_list_envelope.py").read_text(
            encoding="utf-8"
        )
        reservation_range_page = (
            package / "models" / "reservation_range_page_envelope.py"
        ).read_text(encoding="utf-8")
        if "server_time" in reservation_list or "next_cursor" in reservation_list:
            raise RuntimeError("legacy 예약 목록 codegen에 range 필드가 섞였습니다.")
        if "server_time: datetime.datetime" not in reservation_range_page:
            raise RuntimeError("예약 범위 조회 codegen serverTime이 누락됐습니다.")
        if "next_cursor: None | str" not in reservation_range_page:
            raise RuntimeError("예약 범위 조회 codegen nextCursor가 누락됐습니다.")
        developer_room_type = (
            package / "models" / "developer_room_type_catalog_item.py"
        ).read_text(encoding="utf-8")
        for field in ("base_occupancy: int", "max_occupancy: int", "version: int"):
            if field not in developer_room_type:
                raise RuntimeError(f"개발자 객실 유형 codegen 필드가 누락됐습니다: {field}")
        reclean_publish = (
            package / "api" / "cleaning_templates" / "publish_reclean_template.py"
        ).read_text(encoding="utf-8")
        if "status_code == 201" not in reclean_publish:
            raise RuntimeError("재청소 게시 성공 응답이 생성된 클라이언트에서 누락됐습니다.")
        generated_audit_type = package / "models" / "developer_audit_event_type.py"
        checked_in_package = console_root / "src" / "room_management_console" / "generated"
        checked_in_audit_type = checked_in_package / "models" / "developer_audit_event_type.py"
        expected_audit_types = set(audit_event_types)
        for label, path in (
            ("ephemeral", generated_audit_type),
            ("checked-in", checked_in_audit_type),
        ):
            actual = generated_enum_values(path)
            if len(actual) != 75 or set(actual) != expected_audit_types:
                raise RuntimeError(
                    f"{label} developer 감사 이벤트 생성물이 source 75종과 다릅니다."
                )
        for label, summary_path in (
            (
                "ephemeral",
                package / "models" / "developer_audit_event_summary.py",
            ),
            (
                "checked-in",
                checked_in_package / "models" / "developer_audit_event_summary.py",
            ),
        ):
            generated_summary = summary_path.read_text(encoding="utf-8")
            for field in (
                "occupied: bool | Unset",
                "display_status_override: None | RoomPrimaryDisplayStatus | Unset",
                "room_state_version: int | Unset",
                "replacement_target_id: UUID | Unset",
                "cancelled_cleaning_count: int | Unset",
                "released_operation_block_count: int | Unset",
                "resolved_room_issue_count: int | Unset",
                "candles_cleared: bool | Unset",
            ):
                if field not in generated_summary:
                    raise RuntimeError(
                        f"{label} developer 감사 safe summary 필드가 누락됐습니다: {field}"
                    )
        if not compileall.compile_dir(package, quiet=1):
            raise RuntimeError("업무 Python codegen 결과를 컴파일할 수 없습니다.")

    print("full OpenAPI reservation/push/payroll/complaint/room-PIN Python ephemeral codegen PASS")


if __name__ == "__main__":
    main()
