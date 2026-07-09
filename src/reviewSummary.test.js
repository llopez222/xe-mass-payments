import { describe, it, expect } from 'vitest';
import { buildReviewSummary } from './reviewSummary.js';

describe('buildReviewSummary', () => {
  it('surfaces warnings, exclusions and new beneficiaries before submission', () => {
    const summary = buildReviewSummary({
      preview: {
        mode: 'smart',
        fundingCcy: 'GBP',
        recipientsTotal: 4,
        feeTotal: 12,
        feeSavingsGBP: 20,
        debitTotalGBP: 450,
        debitTotalNative: null,
        excludedCount: 1,
        newBeneficiaryCount: 2,
        recipientBreakdown: [{ ccy: 'EUR', count: 2, local: 200 }],
        fxRows: [],
      },
      batchName: 'July supplier payments',
      paymentType: 'Suppliers',
      batchConfig: {
        funding_mode: 'smart',
        funding_account: 'GBP',
        funding_fallback: 'USD',
      },
    });

    expect(summary.status).toBe('needs-attention');
    expect(summary.highlights).toEqual(expect.arrayContaining([
      '1 recipient excluded from this batch',
      '2 first-time beneficiaries need validation',
    ]));
    expect(summary.fundingLabel).toBe('Smart allocation · fallback USD');
  });

  it('marks the batch ready when there are no blockers', () => {
    const summary = buildReviewSummary({
      preview: {
        mode: 'single',
        fundingCcy: 'GBP',
        recipientsTotal: 3,
        feeTotal: 5,
        feeSavingsGBP: 0,
        debitTotalGBP: 300,
        debitTotalNative: 300,
        excludedCount: 0,
        newBeneficiaryCount: 0,
        recipientBreakdown: [{ ccy: 'GBP', count: 3, local: 300 }],
        fxRows: [],
      },
      batchName: 'Payroll',
      paymentType: 'Payroll',
      batchConfig: {
        funding_mode: 'single',
        funding_account: 'GBP',
        funding_fallback: 'USD',
      },
    });

    expect(summary.status).toBe('ready');
    expect(summary.highlights).toEqual([]);
    expect(summary.fundingLabel).toBe('Single account · GBP');
  });
});
