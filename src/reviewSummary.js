const formatCount = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;

export const buildReviewSummary = ({ preview, batchName, paymentType, batchConfig }) => {
  const mode = preview?.mode || batchConfig?.funding_mode || 'single';
  const fundingCcy = preview?.fundingCcy || batchConfig?.funding_account || 'GBP';
  const fallbackCcy = batchConfig?.funding_fallback || preview?.fundingCcy || fundingCcy;
  const excludedCount = preview?.excludedCount || 0;
  const newBeneficiaryCount = preview?.newBeneficiaryCount || 0;
  const highlights = [];

  if (excludedCount > 0) {
    highlights.push(`${formatCount(excludedCount, 'recipient', 'recipients')} excluded from this batch`);
  }
  if (newBeneficiaryCount > 0) {
    highlights.push(`${formatCount(newBeneficiaryCount, 'first-time beneficiary', 'first-time beneficiaries')} need validation`);
  }

  return {
    status: highlights.length > 0 ? 'needs-attention' : 'ready',
    title: highlights.length > 0 ? 'Needs a quick review' : 'Ready to submit',
    subtitle: highlights.length > 0
      ? 'The batch is configured, but a few items still need your attention before it can move forward.'
      : 'Everything is set for this batch. Review the funding and rates, then submit when you are happy.',
    fundingLabel: mode === 'smart'
      ? `Smart allocation · fallback ${fallbackCcy}`
      : `Single account · ${fundingCcy}`,
    highlights,
    batchName: batchName || 'New batch payment',
    paymentType: paymentType || 'General',
  };
};
