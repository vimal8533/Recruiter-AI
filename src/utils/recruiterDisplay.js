/**
 * Derives classification and outreach badge states for a recruiter lead
 * using backend eligibility fields as the single source of truth (failing closed).
 */
export function getRecruiterClassificationBadge(lead) {
  if (!lead) {
    return { label: 'Unknown', variant: 'neutral' }
  }

  if (lead.isTestData || lead.status === 'Test Data') {
    return { label: 'Test Data', variant: 'warning' }
  }

  if (lead.isSample || lead.status === 'Sample Lead') {
    return { label: lead.status || 'Sample Lead', variant: 'demo' }
  }

  if (lead.emailDeliverable === false || lead.status === 'Non-Deliverable') {
    return { label: 'Non-Deliverable', variant: 'neutral' }
  }

  return { label: 'Live Lead', variant: 'success' }
}

export function getRecruiterOutreachBadge(lead) {
  if (!lead) {
    return { label: 'Blocked', variant: 'warning', eligible: false }
  }

  const isExplicitlyEligible =
    lead.outreachEligible === true &&
    lead.outreachBlocked === false &&
    lead.emailDeliverable === true &&
    !lead.isTestData &&
    !lead.isSample &&
    lead.status !== 'Test Data' &&
    lead.status !== 'Sample Lead'

  if (isExplicitlyEligible) {
    return { label: 'Eligible', variant: 'success', eligible: true }
  }

  return { label: 'Blocked', variant: 'warning', eligible: false }
}
