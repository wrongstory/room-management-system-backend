import { describe, expect, it } from 'vitest';
import { openApiDocument } from '../supabase/functions/_shared/openapi.js';

describe('#660 deployed frontend rejection capability probe', () => {
  const schemas = openApiDocument.components.schemas;
  const paths = openApiDocument.paths;

  it('resolves the rejection request in one reference and advertises optional string input', () => {
    const operation = paths['/v1/inspections/{submissionId}/reject'].post;
    const request = operation.requestBody.content['application/json'].schema;
    const name = request.$ref.split('/').pop() as keyof typeof schemas;
    const schema = schemas[name];
    expect(schema).toMatchObject({
      required: ['reasonCode'],
      properties: {
        reasonCode: { enum: ['QUALITY_REWORK', 'EVIDENCE_INCOMPLETE', 'CLEANING_INCOMPLETE'] },
        reasonText: { type: 'string', minLength: 1, maxLength: 500 }
      }
    });
    const approval = paths['/v1/inspections/{submissionId}/approve'].post;
    expect(approval.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/InspectionDecisionRequest');
    expect(schemas.InspectionDecisionRequest.properties).not.toHaveProperty('reasonText');
  });

  it('publishes nullable reason fields on the decision and the original and historical submission', () => {
    const nullable = { type: ['string', 'null'], maxLength: 500 };
    const inspection = schemas.InspectionDecisionEnvelope.properties.inspection;
    expect(inspection.properties.reasonText).toMatchObject(nullable);
    expect(inspection.oneOf).toEqual([
      { properties: { decision: { const: 'approved' } } },
      { properties: { decision: { const: 'rejected' } }, required: ['reasonText'] }
    ]);
    expect(schemas.CleaningSubmission.properties.inspectionReasonText).toMatchObject(nullable);
    expect(schemas.CleaningHistorySubmission.properties.inspectionReasonText).toMatchObject(nullable);
  });
});
