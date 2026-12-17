import fs from 'node:fs'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import { DEFAULT_RESUME_UPLOAD_DIR } from '../middleware/upload.js'
import { recordActivity } from './activityLogService.js'
import {
  exportCustomizedResumeFile,
  getCustomizedResumeById,
} from './candidateMatchingService.js'
import {
  getCandidateById,
  getCandidateResumeDownload,
} from './candidateService.js'
import { generateEmailDraftWithGemini } from './geminiService.js'
import {
  extractReferencesList,
  fetchGmailInboxReplies,
  getGmailConnectionStatus,
  normalizeMessageId,
  parseAndValidateEmailList,
  sendEmailViaGmailSmtp,
} from './gmailService.js'
import { validateOutreachDraftCompliance } from './outreachCompliance.js'
import { getPostById } from './postService.js'
import { getRecruiterById, listRecruiters } from './recruiterService.js'
import { assessEmailDeliverability } from './testDataClassifier.js'

function formatDraftRow(row) {
  return {
    id: row.id,
    recruiterId: row.recruiter_id,
    jobPostId: row.job_post_id,
    candidateId: row.candidate_id || null,
    candidateName: row.candidate_name || null,
    customizedResumeId: row.customized_resume_id || null,
    customizedResumeTitle: row.customized_resume_title || null,
    customizedResumeVersion: row.customized_resume_version || null,
    parentLogId: row.parent_log_id || null,
    attachmentType:
      row.attachment_type ||
      (row.customized_resume_id ? 'customized_resume' : 'none'),
    attachmentName: row.attachment_name || null,
    candidateNote: row.candidate_note || '',
    recipientName: row.recipient_name || row.recruiter_name || 'Hiring Team',
    recipientEmail: row.recipient_email || row.recruiter_email || '',
    company: row.recruiter_company || '',
    jobTitle: row.job_title || '',
    ccEmails: row.cc_emails || '',
    bccEmails: row.bcc_emails || '',
    subject: row.subject,
    body: row.body,
    status: row.status,
    reviewStatus: row.review_status || 'pending_review',
    aiGenerated: Boolean(row.ai_generated),
    aiModel: row.ai_model || null,
    messageId: row.message_id || null,
    inReplyTo: row.in_reply_to || null,
    referencesHeader: row.references_header || null,
    sentAt: row.sent_at || null,
    repliedAt: row.replied_at || null,
    replyMessageId: row.reply_message_id || null,
    replyFrom: row.reply_from || null,
    replySnippet: row.reply_snippet || null,
    followUpSentAt: row.follow_up_sent_at || null,
    deliveryError: row.delivery_error || null,
    isSample: Boolean(row.is_sample),
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  }
}

function resolveDraftAttachment(
  db,
  { candidate, candidateId, customizedResumeId, attachmentType = 'none' },
) {
  if (customizedResumeId || attachmentType === 'customized_resume') {
    if (!candidateId) {
      throw new AppError(
        'candidateId is required when referencing a customized resume.',
        400,
      )
    }
    const resume = getCustomizedResumeById(
      db,
      candidateId,
      customizedResumeId,
    )
    if (!resume) {
      throw new AppError(
        `Customized resume ${customizedResumeId} not found for candidate ${candidateId}.`,
        404,
      )
    }
    return {
      customizedResume: resume,
      attachmentType: 'customized_resume',
      attachmentName: `v${resume.versionNumber}: ${resume.title}`,
    }
  }

  if (attachmentType === 'original_resume') {
    if (!candidateId || !candidate) {
      throw new AppError(
        'candidateId is required when attaching the original resume.',
        400,
      )
    }
    if (!candidate.resume) {
      throw new AppError(
        `Candidate ${candidate.name} does not have an uploaded original resume file.`,
        400,
      )
    }
    return {
      customizedResume: null,
      attachmentType: 'original_resume',
      attachmentName: candidate.resume.originalName,
    }
  }

  return {
    customizedResume: null,
    attachmentType: 'none',
    attachmentName: null,
  }
}

function normalizeOrgName(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|staffing|solutions|services|group|partners|technologies|tech)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function assertRecruiterPostAssociation(db, recruiter, post) {
  const postEmail =
    typeof post.recruiterEmail === 'string'
      ? post.recruiterEmail.trim().toLowerCase()
      : ''
  const recruiterEmail =
    typeof recruiter.email === 'string'
      ? recruiter.email.trim().toLowerCase()
      : ''

  if (postEmail && recruiterEmail && postEmail !== recruiterEmail) {
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'outreach_mismatch_blocked',
      message: `Blocked outreach: recruiter ${recruiter.name} (${recruiterEmail}) is not associated with job post "${post.title}" (${postEmail}).`,
      status: 'warning',
      metadata: {
        recruiterId: recruiter.id,
        recruiterEmail,
        jobPostId: post.id,
        expectedPostEmail: postEmail,
      },
    })
    throw new AppError(
      `Selected recruiter (${recruiter.email}) does not match the recruiter on job post "${post.title}" (${post.recruiterEmail}). Please select the matching recruiter.`,
      400,
    )
  }

  if (!postEmail) {
    const postAgency = normalizeOrgName(post.agency)
    const recCompany = normalizeOrgName(recruiter.company)
    if (
      postAgency &&
      postAgency !== 'not specified' &&
      recCompany &&
      recCompany !== 'not specified' &&
      postAgency !== recCompany
    ) {
      recordActivity(db, {
        category: 'Email Outreach',
        action: 'outreach_mismatch_blocked',
        message: `Blocked outreach: recruiter company "${recruiter.company}" does not match job post agency "${post.agency}".`,
        status: 'warning',
        metadata: {
          recruiterId: recruiter.id,
          jobPostId: post.id,
          recruiterCompany: recruiter.company,
          postAgency: post.agency,
        },
      })
      throw new AppError(
        `Selected recruiter (${recruiter.company}) is not associated with job post "${post.title}" (${post.agency}). Please select the matching recruiter or post.`,
        400,
      )
    }
  }
}

function assertEligibleRecruiterAndPost(db, recruiterId, jobPostId) {
  const recruiter = getRecruiterById(db, recruiterId)
  if (!recruiter) {
    throw new AppError(`Recruiter ${recruiterId} not found.`, 404)
  }

  if (
    recruiter.outreachEligible !== true ||
    recruiter.outreachBlocked ||
    recruiter.isTestData ||
    recruiter.isSample ||
    !recruiter.emailDeliverable
  ) {
    const reason =
      recruiter.outreachBlockReason ||
      'Test Data, Sample Lead, or non-deliverable reserved domain'
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'outreach_blocked',
      message: `Blocked draft action for ${recruiter.name} (${recruiter.email}): ${reason}.`,
      status: 'warning',
      metadata: {
        recruiterId: recruiter.id,
        email: recruiter.email,
        reason,
      },
    })
    throw new AppError(`Email outreach blocked: ${reason}.`, 403)
  }

  const post = getPostById(db, jobPostId)
  if (!post) {
    throw new AppError(`Job post ${jobPostId} not found.`, 404)
  }

  if (post.isTestData || post.isSample) {
    const reason = post.isTestData
      ? 'Associated job post is marked as Test Data'
      : 'Associated job post is Sample Data'
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'outreach_blocked',
      message: `Blocked draft action for post "${post.title}": ${reason}.`,
      status: 'warning',
      metadata: { jobPostId: post.id, reason },
    })
    throw new AppError(`Email outreach blocked: ${reason}.`, 403)
  }

  assertRecruiterPostAssociation(db, recruiter, post)

  return { recruiter, post }
}

export function getOutreachEligibility(db, gmailOptions = {}) {
  const allRecruiters = listRecruiters(db, { includeSample: true })
  const gmailStatus = getGmailConnectionStatus(db, gmailOptions)

  const eligibleRecruiters = allRecruiters.filter(
    (lead) => lead.outreachEligible === true && !lead.outreachBlocked,
  )

  const blockedRecruiters = allRecruiters.filter(
    (lead) => lead.outreachEligible !== true || lead.outreachBlocked,
  )

  return {
    sendingEnabled: gmailStatus.sendingEnabled,
    gmailStatus,
    eligibleRecruiters,
    blockedRecruiters,
  }
}

export function validateOutreachTarget(db, { recruiterId, email, jobPostId = null }) {
  let targetLead = null
  if (recruiterId !== undefined && recruiterId !== null) {
    targetLead = getRecruiterById(db, Number(recruiterId))
    if (!targetLead) {
      throw new AppError(`Recruiter ${recruiterId} not found.`, 404)
    }
  } else if (typeof email === 'string' && email.trim()) {
    const normalized = email.trim().toLowerCase()
    const row = db
      .prepare('SELECT id FROM recruiters WHERE email = ?')
      .get(normalized)
    if (row) {
      targetLead = getRecruiterById(db, row.id)
    } else {
      const check = assessEmailDeliverability(normalized)
      if (!check.deliverable) {
        recordActivity(db, {
          category: 'Email Outreach',
          action: 'outreach_blocked',
          message: `Blocked outreach to ${normalized}: ${check.reason}.`,
          status: 'warning',
          metadata: { email: normalized, reason: check.reason },
        })
        throw new AppError(`Email outreach blocked: ${check.reason}.`, 403)
      }
      return {
        eligible: true,
        sendingEnabled: false,
        email: normalized,
        message:
          'Email passed deliverability validation, but automatic email sending remains disabled.',
      }
    }
  } else {
    throw new AppError('recruiterId or email is required.', 400)
  }

  if (
    targetLead.isTestData ||
    targetLead.isSample ||
    targetLead.outreachBlocked ||
    !targetLead.emailDeliverable
  ) {
    const reason =
      targetLead.outreachBlockReason ||
      'Test Data, Sample, or non-deliverable reserved domain'
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'outreach_blocked',
      message: `Blocked outreach to ${targetLead.name} (${targetLead.email}): ${reason}.`,
      status: 'warning',
      metadata: {
        recruiterId: targetLead.id,
        email: targetLead.email,
        isTestData: targetLead.isTestData,
        reason,
      },
    })
    throw new AppError(`Email outreach blocked: ${reason}.`, 403)
  }

  if (jobPostId) {
    const post = getPostById(db, Number(jobPostId))
    if (!post) {
      throw new AppError(`Job post ${jobPostId} not found.`, 404)
    }
    assertRecruiterPostAssociation(db, targetLead, post)
  }

  return {
    eligible: true,
    sendingEnabled: false,
    recruiter: targetLead,
    message:
      'Recipient passed outreach eligibility checks, but automatic email sending remains disabled.',
  }
}

export async function generateEmailDraft(
  db,
  {
    recruiterId,
    jobPostId,
    candidateId = null,
    customizedResumeId = null,
    attachmentType = 'none',
    candidateNote = '',
    regenerate = false,
  },
  geminiOptions = {},
) {
  const { recruiter, post } = assertEligibleRecruiterAndPost(
    db,
    recruiterId,
    jobPostId,
  )

  let candidate = null
  if (candidateId) {
    candidate = getCandidateById(db, candidateId)
    if (!candidate) {
      throw new AppError(`Candidate ${candidateId} not found.`, 404)
    }
  }

  const attachment = resolveDraftAttachment(db, {
    candidate,
    candidateId,
    customizedResumeId,
    attachmentType,
  })
  const customizedResume = attachment.customizedResume

  let generated
  try {
    generated = await generateEmailDraftWithGemini(
      {
        recruiter,
        post,
        candidate,
        customizedResume,
        attachmentName: attachment.attachmentName,
        candidateNote,
        regenerate,
      },
      geminiOptions,
    )
  } catch (err) {
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'draft_generation_failed',
      message: err.message || 'AI email draft generation failed.',
      status: 'error',
      metadata: {
        recruiterId: recruiter.id,
        jobPostId: post.id,
        candidateId: candidate?.id || null,
        customizedResumeId: customizedResume?.id || null,
        attachmentType: attachment.attachmentType,
      },
    })
    throw err
  }

  recordActivity(db, {
    category: 'Email Outreach',
    action: regenerate ? 'draft_regenerated' : 'draft_generated',
    message: `${regenerate ? 'Regenerated' : 'Generated'} AI email draft for ${recruiter.name} (${recruiter.email}) regarding "${post.title}"${candidate ? ` for candidate ${candidate.name}` : ''}${attachment.attachmentName ? ` (attachment: ${attachment.attachmentName})` : ''}.`,
    status: 'success',
    metadata: {
      recruiterId: recruiter.id,
      jobPostId: post.id,
      candidateId: candidate?.id || null,
      customizedResumeId: customizedResume?.id || null,
      attachmentType: attachment.attachmentType,
      aiModel: generated.aiModel,
    },
  })

  return {
    recruiterId: recruiter.id,
    jobPostId: post.id,
    candidateId: candidate?.id || null,
    candidateName: candidate?.name || null,
    customizedResumeId: customizedResume?.id || null,
    customizedResumeTitle: customizedResume?.title || null,
    attachmentType: attachment.attachmentType,
    attachmentName: attachment.attachmentName,
    recipientName: recruiter.name,
    recipientEmail: recruiter.email,
    company: recruiter.company,
    jobTitle: post.title,
    subject: generated.subject,
    body: generated.body,
    aiGenerated: true,
    aiModel: generated.aiModel,
    aiMeta: generated.aiMeta || null,
    reviewStatus: 'pending_review',
    sendingEnabled: false,
  }
}

export function listSavedDrafts(db) {
  const rows = db
    .prepare(`
      SELECT
        e.*,
        r.name AS recruiter_name,
        r.email AS recruiter_email,
        r.company AS recruiter_company,
        p.title AS job_title,
        c.name AS candidate_name,
        cr.title AS customized_resume_title,
        cr.version_number AS customized_resume_version
      FROM email_outreach_logs e
      LEFT JOIN recruiters r ON r.id = e.recruiter_id
      LEFT JOIN job_posts p ON p.id = e.job_post_id
      LEFT JOIN candidates c ON c.id = e.candidate_id
      LEFT JOIN customized_resumes cr ON cr.id = e.customized_resume_id
      WHERE e.is_sample = 0
      ORDER BY e.id DESC
    `)
    .all()

  return rows.map(formatDraftRow)
}

export function getSavedDraftById(db, id) {
  const row = db
    .prepare(`
      SELECT
        e.*,
        r.name AS recruiter_name,
        r.email AS recruiter_email,
        r.company AS recruiter_company,
        p.title AS job_title,
        c.name AS candidate_name,
        cr.title AS customized_resume_title,
        cr.version_number AS customized_resume_version
      FROM email_outreach_logs e
      LEFT JOIN recruiters r ON r.id = e.recruiter_id
      LEFT JOIN job_posts p ON p.id = e.job_post_id
      LEFT JOIN candidates c ON c.id = e.candidate_id
      LEFT JOIN customized_resumes cr ON cr.id = e.customized_resume_id
      WHERE e.id = ? AND e.is_sample = 0
    `)
    .get(id)

  return row ? formatDraftRow(row) : null
}

export function saveEmailDraft(
  db,
  {
    recruiterId,
    jobPostId,
    candidateId = null,
    customizedResumeId = null,
    attachmentType = 'none',
    candidateNote = '',
    subject,
    body,
    aiGenerated = false,
    aiModel = null,
  },
) {
  const { recruiter, post } = assertEligibleRecruiterAndPost(
    db,
    recruiterId,
    jobPostId,
  )

  let candidate = null
  if (candidateId) {
    candidate = getCandidateById(db, candidateId)
    if (!candidate) {
      throw new AppError(`Candidate ${candidateId} not found.`, 404)
    }
  }

  const attachment = resolveDraftAttachment(db, {
    candidate,
    candidateId,
    customizedResumeId,
    attachmentType,
  })

  const normalizedSubject = subject.trim()
  const normalizedBody = body.trim()

  validateOutreachDraftCompliance({
    subject: normalizedSubject,
    body: normalizedBody,
    post,
    candidate,
    customizedResume: attachment.customizedResume,
    candidateNote,
  })

  const existingDuplicate = db
    .prepare(`
      SELECT id FROM email_outreach_logs
      WHERE recruiter_id = ?
        AND job_post_id = ?
        AND COALESCE(candidate_id, 0) = COALESCE(?, 0)
        AND LOWER(TRIM(subject)) = LOWER(?)
        AND body = ?
        AND is_sample = 0
        AND COALESCE(review_status, 'pending_review') != 'rejected'
      ORDER BY id DESC
      LIMIT 1
    `)
    .get(
      recruiter.id,
      post.id,
      candidateId || null,
      normalizedSubject,
      normalizedBody,
    )

  if (existingDuplicate) {
    const existingDraft = getSavedDraftById(db, existingDuplicate.id)
    return {
      ...existingDraft,
      duplicatePrevented: true,
    }
  }

  const result = db
    .prepare(`
      INSERT INTO email_outreach_logs (
        recruiter_id, job_post_id, candidate_id, customized_resume_id,
        attachment_type, attachment_name, candidate_note,
        recipient_name, recipient_email, subject, body, status,
        review_status, ai_generated, ai_model, is_sample, updated_at
      ) VALUES (
        @recruiter_id, @job_post_id, @candidate_id, @customized_resume_id,
        @attachment_type, @attachment_name, @candidate_note,
        @recipient_name, @recipient_email, @subject, @body, 'pending',
        'pending_review', @ai_generated, @ai_model, 0, datetime('now')
      )
    `)
    .run({
      recruiter_id: recruiter.id,
      job_post_id: post.id,
      candidate_id: candidateId || null,
      customized_resume_id: attachment.customizedResume?.id || null,
      attachment_type: attachment.attachmentType,
      attachment_name: attachment.attachmentName,
      candidate_note: candidateNote,
      recipient_name: recruiter.name,
      recipient_email: recruiter.email,
      subject: normalizedSubject,
      body: normalizedBody,
      ai_generated: aiGenerated ? 1 : 0,
      ai_model: aiModel,
    })

  const saved = getSavedDraftById(db, Number(result.lastInsertRowid))

  recordActivity(db, {
    category: 'Email Outreach',
    action: 'draft_saved',
    message: `Saved pending email draft "${saved.subject}" for ${recruiter.name} (manual review required).`,
    status: 'success',
    metadata: {
      draftId: saved.id,
      recruiterId: recruiter.id,
      jobPostId: post.id,
      candidateId: candidateId || null,
      customizedResumeId: attachment.customizedResume?.id || null,
      attachmentType: attachment.attachmentType,
    },
  })

  return saved
}

export function updateEmailDraft(db, id, { subject, body }) {
  const existing = getSavedDraftById(db, id)
  if (!existing) {
    throw new AppError(`Email draft ${id} not found.`, 404)
  }

  const post = existing.jobPostId ? getPostById(db, existing.jobPostId) : null
  const candidate = existing.candidateId
    ? getCandidateById(db, existing.candidateId)
    : null
  const customizedResume =
    existing.candidateId && existing.customizedResumeId
      ? getCustomizedResumeById(
          db,
          existing.candidateId,
          existing.customizedResumeId,
        )
      : null

  const normalizedSubject = subject.trim()
  const normalizedBody = body.trim()

  validateOutreachDraftCompliance({
    subject: normalizedSubject,
    body: normalizedBody,
    post,
    candidate,
    customizedResume,
    candidateNote: existing.candidateNote,
  })

  db.prepare(`
    UPDATE email_outreach_logs
    SET subject = ?,
        body = ?,
        status = 'pending',
        review_status = 'pending_review',
        updated_at = datetime('now')
    WHERE id = ? AND is_sample = 0
  `).run(normalizedSubject, normalizedBody, id)

  const updated = getSavedDraftById(db, id)

  recordActivity(db, {
    category: 'Email Outreach',
    action: 'draft_updated',
    message: `Updated email draft "${updated.subject}" (reset to pending review).`,
    status: 'info',
    metadata: { draftId: id },
  })

  return updated
}

export function approveEmailDraft(db, id) {
  const existing = getSavedDraftById(db, id)
  if (!existing) {
    throw new AppError(`Email draft ${id} not found.`, 404)
  }

  if (existing.recruiterId && existing.jobPostId) {
    assertEligibleRecruiterAndPost(db, existing.recruiterId, existing.jobPostId)
  }

  const post = existing.jobPostId ? getPostById(db, existing.jobPostId) : null
  const candidate = existing.candidateId
    ? getCandidateById(db, existing.candidateId)
    : null
  const customizedResume =
    existing.candidateId && existing.customizedResumeId
      ? getCustomizedResumeById(
          db,
          existing.candidateId,
          existing.customizedResumeId,
        )
      : null

  validateOutreachDraftCompliance({
    subject: existing.subject,
    body: existing.body,
    post,
    candidate,
    customizedResume,
    candidateNote: existing.candidateNote,
  })

  db.prepare(`
    UPDATE email_outreach_logs
    SET status = 'pending',
        review_status = 'approved',
        updated_at = datetime('now')
    WHERE id = ? AND is_sample = 0
  `).run(id)

  const approved = getSavedDraftById(db, id)

  recordActivity(db, {
    category: 'Email Outreach',
    action: 'draft_approved',
    message: `Manually approved draft "${approved.subject}" for ${approved.recipientName} (sending remains disabled).`,
    status: 'info',
    metadata: { draftId: id },
  })

  return approved
}

export function rejectEmailDraft(db, id, { reason = '' } = {}) {
  const existing = getSavedDraftById(db, id)
  if (!existing) {
    throw new AppError(`Email draft ${id} not found.`, 404)
  }

  db.prepare(`
    UPDATE email_outreach_logs
    SET status = 'draft',
        review_status = 'rejected',
        updated_at = datetime('now')
    WHERE id = ? AND is_sample = 0
  `).run(id)

  const rejected = getSavedDraftById(db, id)

  recordActivity(db, {
    category: 'Email Outreach',
    action: 'draft_rejected',
    message: `Rejected email draft "${rejected.subject}"${reason ? ` (${reason})` : ''} during manual review.`,
    status: 'warning',
    metadata: { draftId: id, ...(reason ? { reason } : {}) },
  })

  return rejected
}

export function deleteEmailDraft(db, id) {
  const existing = getSavedDraftById(db, id)
  if (!existing) {
    return false
  }

  const result = db
    .prepare('DELETE FROM email_outreach_logs WHERE id = ? AND is_sample = 0')
    .run(id)

  if (result.changes > 0) {
    recordActivity(db, {
      category: 'Email Outreach',
      action: 'draft_deleted',
      message: `Deleted email draft "${existing.subject}".`,
      status: 'info',
      metadata: { draftId: id },
    })
  }

  return result.changes > 0
}

function assertNoDuplicateSentSubmission(
  db,
  { recipientEmail, jobPostId, candidateId = null, parentLogId = null, excludeId = null },
) {
  if (parentLogId) {
    const existingFollowUp = db
      .prepare(`
        SELECT id FROM email_outreach_logs
        WHERE parent_log_id = ?
          AND id != COALESCE(?, -1)
          AND status IN ('sent', 'replied', 'followed_up')
          AND is_sample = 0
        LIMIT 1
      `)
      .get(parentLogId, excludeId)
    if (existingFollowUp) {
      throw new AppError(
        'Duplicate follow-up blocked: a follow-up has already been sent for this thread.',
        409,
      )
    }
    return
  }

  const existingSent = db
    .prepare(`
      SELECT id FROM email_outreach_logs
      WHERE LOWER(recipient_email) = LOWER(?)
        AND job_post_id = ?
        AND COALESCE(candidate_id, 0) = COALESCE(?, 0)
        AND parent_log_id IS NULL
        AND id != COALESCE(?, -1)
        AND status IN ('sent', 'replied', 'followed_up')
        AND is_sample = 0
      LIMIT 1
    `)
    .get(recipientEmail, jobPostId, candidateId || null, excludeId)

  if (existingSent) {
    throw new AppError(
      `Duplicate submission blocked: an outreach email to ${recipientEmail} for this job and candidate has already been sent.`,
      409,
    )
  }
}

async function buildNodemailerAttachments(
  db,
  { attachmentType, candidateId, customizedResumeId },
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  if (attachmentType === 'customized_resume' && customizedResumeId && candidateId) {
    const exported = await exportCustomizedResumeFile(
      db,
      candidateId,
      customizedResumeId,
      'pdf',
    )
    return [
      {
        filename: exported.fileName,
        content: exported.buffer,
        contentType: 'application/pdf',
      },
    ]
  }

  if (attachmentType === 'original_resume' && candidateId) {
    const resumeFile = getCandidateResumeDownload(db, candidateId, uploadDir)
    const buffer = fs.readFileSync(resumeFile.filePath)
    return [
      {
        filename: resumeFile.originalName,
        content: buffer,
        contentType: resumeFile.mimeType,
      },
    ]
  }

  return []
}

/**
 * Explicitly approved one-click sending via Gmail SMTP with PDF resume attachment,
 * CC/BCC validation, duplicate send prevention, and delivery history persistence.
 */
export async function sendApprovedEmailDraft(
  db,
  {
    draftId = null,
    recruiterId = null,
    jobPostId = null,
    candidateId = null,
    customizedResumeId = null,
    attachmentType = 'none',
    candidateNote = '',
    subject = '',
    body = '',
    cc = '',
    bcc = '',
    approved = false,
  },
  options = {},
) {
  if (!approved) {
    throw new AppError(
      'Explicit user approval is required before sending an email.',
      400,
    )
  }

  const gmailStatus = getGmailConnectionStatus(db, options.gmail)
  if (!gmailStatus.configured || !gmailStatus.verified) {
    throw new AppError(
      'Live email sending is disabled until Gmail SMTP credentials are configured and verified in Settings.',
      403,
    )
  }

  let activeDraft = null
  if (draftId) {
    activeDraft = getSavedDraftById(db, draftId)
    if (!activeDraft) {
      throw new AppError(`Email draft ${draftId} not found.`, 404)
    }
    if (['sent', 'replied', 'followed_up'].includes(activeDraft.status)) {
      throw new AppError('This email draft has already been sent.', 409)
    }
  }

  const effRecruiterId = activeDraft ? activeDraft.recruiterId : recruiterId
  const effJobPostId = activeDraft ? activeDraft.jobPostId : jobPostId
  const effCandidateId = activeDraft
    ? activeDraft.candidateId
    : candidateId || null
  const effResumeId =
    customizedResumeId || activeDraft?.customizedResumeId || null
  const effAttachmentType = effResumeId
    ? 'customized_resume'
    : activeDraft?.attachmentType || attachmentType || 'none'
  const effCandidateNote =
    (candidateNote && candidateNote.trim()) || activeDraft?.candidateNote || ''
  const effSubject = (subject && subject.trim()) || activeDraft?.subject || ''
  const effBody = (body && body.trim()) || activeDraft?.body || ''
  const effParentLogId = activeDraft?.parentLogId || null

  const { recruiter, post } = assertEligibleRecruiterAndPost(
    db,
    effRecruiterId,
    effJobPostId,
  )

  let candidate = null
  if (effCandidateId) {
    candidate = getCandidateById(db, effCandidateId)
    if (!candidate) {
      throw new AppError(`Candidate ${effCandidateId} not found.`, 404)
    }
  }

  const attachment = resolveDraftAttachment(db, {
    candidate,
    candidateId: effCandidateId,
    customizedResumeId: effResumeId,
    attachmentType: effAttachmentType,
  })

  validateOutreachDraftCompliance({
    subject: effSubject,
    body: effBody,
    post,
    candidate,
    customizedResume: attachment.customizedResume,
    candidateNote: effCandidateNote,
  })

  const ccList = parseAndValidateEmailList(
    cc !== undefined && cc !== '' ? cc : gmailStatus.defaultCc,
    'CC',
  )
  const bccList = parseAndValidateEmailList(
    bcc !== undefined && bcc !== '' ? bcc : gmailStatus.defaultBcc,
    'BCC',
  )

  assertNoDuplicateSentSubmission(db, {
    recipientEmail: recruiter.email,
    jobPostId: post.id,
    candidateId: effCandidateId,
    parentLogId: effParentLogId,
    excludeId: activeDraft?.id || null,
  })

  let targetLogId = activeDraft?.id || null
  if (!targetLogId) {
    const insertRes = db
      .prepare(`
        INSERT INTO email_outreach_logs (
          recruiter_id, job_post_id, candidate_id, customized_resume_id,
          attachment_type, attachment_name, candidate_note,
          recipient_name, recipient_email, cc_emails, bcc_emails,
          subject, body, status, review_status, ai_generated, is_sample, updated_at
        ) VALUES (
          @recruiter_id, @job_post_id, @candidate_id, @customized_resume_id,
          @attachment_type, @attachment_name, @candidate_note,
          @recipient_name, @recipient_email, @cc_emails, @bcc_emails,
          @subject, @body, 'pending', 'approved', 1, 0, datetime('now')
        )
      `)
      .run({
        recruiter_id: recruiter.id,
        job_post_id: post.id,
        candidate_id: effCandidateId,
        customized_resume_id: attachment.customizedResume?.id || null,
        attachment_type: attachment.attachmentType,
        attachment_name: attachment.attachmentName,
        candidate_note: effCandidateNote,
        recipient_name: recruiter.name,
        recipient_email: recruiter.email,
        cc_emails: ccList.join(', '),
        bcc_emails: bccList.join(', '),
        subject: effSubject,
        body: effBody,
      })
    targetLogId = Number(insertRes.lastInsertRowid)
  }

  const uploadDir = options.uploadDir || DEFAULT_RESUME_UPLOAD_DIR
  const attachments = await buildNodemailerAttachments(
    db,
    {
      attachmentType: attachment.attachmentType,
      candidateId: effCandidateId,
      customizedResumeId: attachment.customizedResume?.id || null,
    },
    uploadDir,
  )

  const headers = {}
  if (activeDraft?.inReplyTo) {
    headers['In-Reply-To'] = `<${normalizeMessageId(activeDraft.inReplyTo)}>`
  }
  if (activeDraft?.referencesHeader) {
    headers.References = activeDraft.referencesHeader
  }

  try {
    const sendInfo = await sendEmailViaGmailSmtp(
      db,
      {
        to: recruiter.email,
        cc: ccList,
        bcc: bccList,
        subject: effSubject,
        body: effBody,
        headers,
        attachments,
      },
      options.gmail,
    )

    const storedMessageId = normalizeMessageId(sendInfo.messageId || '')
    const nowIso = new Date().toISOString()

    db.prepare(`
      UPDATE email_outreach_logs
      SET subject = @subject,
          body = @body,
          cc_emails = @cc_emails,
          bcc_emails = @bcc_emails,
          status = 'sent',
          review_status = 'approved',
          message_id = @message_id,
          sent_at = @sent_at,
          delivery_error = NULL,
          updated_at = datetime('now')
      WHERE id = @id AND is_sample = 0
    `).run({
      id: targetLogId,
      subject: effSubject,
      body: effBody,
      cc_emails: ccList.join(', '),
      bcc_emails: bccList.join(', '),
      message_id: storedMessageId,
      sent_at: nowIso,
    })

    if (effParentLogId) {
      db.prepare(`
        UPDATE email_outreach_logs
        SET status = 'followed_up',
            follow_up_sent_at = @sent_at,
            updated_at = datetime('now')
        WHERE id = @parent_id AND is_sample = 0
      `).run({
        parent_id: effParentLogId,
        sent_at: nowIso,
      })
    }

    const sentRecord = getSavedDraftById(db, targetLogId)
    recordActivity(db, {
      category: 'Email Outreach',
      action: effParentLogId ? 'follow_up_sent' : 'email_sent',
      message: `${effParentLogId ? 'Sent follow-up email' : 'Sent email'} "${sentRecord.subject}" to ${recruiter.name} (${recruiter.email})${attachment.attachmentName ? ` with attachment ${attachment.attachmentName}` : ''}.`,
      status: 'success',
      metadata: {
        draftId: sentRecord.id,
        parentLogId: effParentLogId,
        messageId: storedMessageId,
        recipientEmail: recruiter.email,
      },
    })

    return sentRecord
  } catch (err) {
    db.prepare(`
      UPDATE email_outreach_logs
      SET status = 'failed',
          delivery_error = @delivery_error,
          updated_at = datetime('now')
      WHERE id = @id AND is_sample = 0
    `).run({
      id: targetLogId,
      delivery_error: String(err.message || 'SMTP delivery failed').slice(0, 500),
    })

    recordActivity(db, {
      category: 'Email Outreach',
      action: 'email_send_failed',
      message: `Failed sending email "${effSubject}" to ${recruiter.email}: ${err.message}`,
      status: 'error',
      metadata: { draftId: targetLogId, recipientEmail: recruiter.email },
    })

    throw err
  }
}

export function listFollowUpEligibleEmails(db, options = {}) {
  const days = Math.max(
    1,
    Number(options.followUpDays || options.config?.followUpDays || env.followUpDays) || 7,
  )
  const cutoffIso = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000,
  ).toISOString()

  const rows = db
    .prepare(`
      SELECT
        e.*,
        r.name AS recruiter_name,
        r.email AS recruiter_email,
        r.company AS recruiter_company,
        p.title AS job_title,
        c.name AS candidate_name,
        cr.title AS customized_resume_title,
        cr.version_number AS customized_resume_version
      FROM email_outreach_logs e
      LEFT JOIN recruiters r ON r.id = e.recruiter_id
      LEFT JOIN job_posts p ON p.id = e.job_post_id
      LEFT JOIN candidates c ON c.id = e.candidate_id
      LEFT JOIN customized_resumes cr ON cr.id = e.customized_resume_id
      WHERE e.is_sample = 0
        AND e.status = 'sent'
        AND e.replied_at IS NULL
        AND e.sent_at IS NOT NULL
        AND e.sent_at <= ?
        AND NOT EXISTS (
          SELECT 1 FROM email_outreach_logs fu
          WHERE fu.parent_log_id = e.id
            AND fu.is_sample = 0
            AND COALESCE(fu.review_status, 'pending_review') != 'rejected'
        )
      ORDER BY e.sent_at ASC
    `)
    .all(cutoffIso)

  return rows.map((row) => ({
    ...formatDraftRow(row),
    daysSinceSent: Math.max(
      0,
      Math.floor((Date.now() - Date.parse(row.sent_at)) / (24 * 60 * 60 * 1000)),
    ),
  }))
}

export async function generateFollowUpDraft(
  db,
  parentLogId,
  { candidateNote = '' } = {},
  options = {},
) {
  const parent = getSavedDraftById(db, parentLogId)
  if (!parent) {
    throw new AppError(`Sent email ${parentLogId} not found.`, 404)
  }
  if (parent.status === 'replied' || parent.repliedAt) {
    throw new AppError(
      'Recruiter has already replied to this email; follow-up is not needed.',
      400,
    )
  }
  if (parent.status !== 'sent' || !parent.sentAt) {
    throw new AppError(
      'Only successfully sent emails without replies are eligible for follow-up.',
      400,
    )
  }

  const followUpDays = Math.max(
    1,
    Number(options.followUpDays || options.config?.followUpDays || env.followUpDays) || 7,
  )
  const ageMs = Date.now() - Date.parse(parent.sentAt)
  if (ageMs < followUpDays * 24 * 60 * 60 * 1000) {
    throw new AppError(
      `Follow-up is eligible after ${followUpDays} days without a reply.`,
      400,
    )
  }

  const existingPendingFollowUp = db
    .prepare(`
      SELECT id FROM email_outreach_logs
      WHERE parent_log_id = ?
        AND is_sample = 0
        AND COALESCE(review_status, 'pending_review') != 'rejected'
      LIMIT 1
    `)
    .get(parent.id)
  if (existingPendingFollowUp) {
    return getSavedDraftById(db, existingPendingFollowUp.id)
  }

  const { recruiter, post } = assertEligibleRecruiterAndPost(
    db,
    parent.recruiterId,
    parent.jobPostId,
  )

  let candidate = null
  if (parent.candidateId) {
    candidate = getCandidateById(db, parent.candidateId)
  }

  const effCandidateNote =
    (candidateNote && candidateNote.trim()) ||
    parent.candidateNote ||
    (candidate ? '' : 'Following up on previously shared verified candidate submission.')

  if (!candidate && !effCandidateNote) {
    throw new AppError(
      'Candidate profile or verified context is required to generate a follow-up.',
      400,
    )
  }

  const attachment = resolveDraftAttachment(db, {
    candidate,
    candidateId: parent.candidateId,
    customizedResumeId: parent.customizedResumeId,
    attachmentType: parent.attachmentType,
  })

  const followUpContext = [
    effCandidateNote,
    `Follow-up context: Polite 7-day follow-up referencing original email sent on ${parent.sentAt.slice(0, 10)} regarding "${post.title}". Ask for feedback without fabricating any new qualifications.`,
  ]
    .filter(Boolean)
    .join(' ')

  const generated = await generateEmailDraftWithGemini(
    {
      recruiter,
      post,
      candidate,
      customizedResume: attachment.customizedResume,
      attachmentName: attachment.attachmentName,
      candidateNote: followUpContext,
      regenerate: false,
    },
    options.gemini,
  )

  const baseSubject = parent.subject.replace(/^Re:\s*/i, '').trim()
  const threadedSubject = `Re: ${baseSubject}`.slice(0, 200)
  const parentMsgId = normalizeMessageId(parent.messageId || '')
  const nextReferences = [parent.referencesHeader, parentMsgId ? `<${parentMsgId}>` : '']
    .filter(Boolean)
    .join(' ')
    .trim()

  validateOutreachDraftCompliance({
    subject: threadedSubject,
    body: generated.body,
    post,
    candidate,
    customizedResume: attachment.customizedResume,
    candidateNote: effCandidateNote,
  })

  const insertRes = db
    .prepare(`
      INSERT INTO email_outreach_logs (
        recruiter_id, job_post_id, candidate_id, customized_resume_id,
        parent_log_id, attachment_type, attachment_name, candidate_note,
        recipient_name, recipient_email, cc_emails, bcc_emails,
        subject, body, status, review_status, ai_generated, ai_model,
        in_reply_to, references_header, is_sample, updated_at
      ) VALUES (
        @recruiter_id, @job_post_id, @candidate_id, @customized_resume_id,
        @parent_log_id, @attachment_type, @attachment_name, @candidate_note,
        @recipient_name, @recipient_email, @cc_emails, @bcc_emails,
        @subject, @body, 'pending', 'pending_review', 1, @ai_model,
        @in_reply_to, @references_header, 0, datetime('now')
      )
    `)
    .run({
      recruiter_id: recruiter.id,
      job_post_id: post.id,
      candidate_id: candidate?.id || null,
      customized_resume_id: attachment.customizedResume?.id || null,
      parent_log_id: parent.id,
      attachment_type: attachment.attachmentType,
      attachment_name: attachment.attachmentName,
      candidate_note: effCandidateNote,
      recipient_name: recruiter.name,
      recipient_email: recruiter.email,
      cc_emails: parent.ccEmails || '',
      bcc_emails: parent.bccEmails || '',
      subject: threadedSubject,
      body: generated.body,
      ai_model: generated.aiModel,
      in_reply_to: parentMsgId || null,
      references_header: nextReferences || null,
    })

  const savedFollowUp = getSavedDraftById(db, Number(insertRes.lastInsertRowid))

  recordActivity(db, {
    category: 'Follow-Up',
    action: 'follow_up_draft_generated',
    message: `Generated threaded follow-up draft "${savedFollowUp.subject}" for ${recruiter.name} (requires approval before sending).`,
    status: 'success',
    metadata: {
      draftId: savedFollowUp.id,
      parentLogId: parent.id,
      inReplyTo: parentMsgId || null,
    },
  })

  return savedFollowUp
}

export async function syncGmailReplies(db, options = {}) {
  const inboxMessages = await fetchGmailInboxReplies(db, options.gmail)

  const sentRows = db
    .prepare(`
      SELECT id, parent_log_id, recipient_email, subject, message_id, status, replied_at
      FROM email_outreach_logs
      WHERE is_sample = 0
        AND status IN ('sent', 'followed_up')
        AND message_id IS NOT NULL
        AND message_id != ''
    `)
    .all()

  const messageMap = new Map()
  for (const row of sentRows) {
    const norm = normalizeMessageId(row.message_id)
    if (norm) messageMap.set(norm, row)
  }

  const updatedEmails = []
  let newRepliesCount = 0

  for (const msg of inboxMessages || []) {
    const replyMsgId = normalizeMessageId(msg.messageId || '')
    const inReplyTo = normalizeMessageId(msg.inReplyTo || '')
    const refs = extractReferencesList(msg.references)
    const candidateIdsToMatch = [inReplyTo, ...refs].filter(Boolean)

    let matchedRow = null
    for (const candidateMsgId of candidateIdsToMatch) {
      if (messageMap.has(candidateMsgId)) {
        matchedRow = messageMap.get(candidateMsgId)
        break
      }
    }

    if (!matchedRow) continue

    const alreadyRecorded =
      matchedRow.status === 'replied' || Boolean(matchedRow.replied_at)
    if (alreadyRecorded) continue

    const repliedAt = msg.receivedAt || new Date().toISOString()
    const replyFrom = (msg.fromEmail || matchedRow.recipient_email || '').trim()
    const replySnippet = String(msg.snippet || msg.subject || '').slice(0, 300)

    db.prepare(`
      UPDATE email_outreach_logs
      SET status = 'replied',
          replied_at = ?,
          reply_message_id = ?,
          reply_from = ?,
          reply_snippet = ?,
          updated_at = datetime('now')
      WHERE id = ? AND is_sample = 0
    `).run(repliedAt, replyMsgId || null, replyFrom, replySnippet, matchedRow.id)

    if (matchedRow.parent_log_id) {
      db.prepare(`
        UPDATE email_outreach_logs
        SET status = 'replied',
            replied_at = COALESCE(replied_at, ?),
            reply_message_id = COALESCE(reply_message_id, ?),
            reply_from = COALESCE(reply_from, ?),
            reply_snippet = COALESCE(reply_snippet, ?),
            updated_at = datetime('now')
        WHERE id = ? AND is_sample = 0
      `).run(
        repliedAt,
        replyMsgId || null,
        replyFrom,
        replySnippet,
        matchedRow.parent_log_id,
      )
    }

    matchedRow.status = 'replied'
    matchedRow.replied_at = repliedAt
    newRepliesCount += 1
    updatedEmails.push(getSavedDraftById(db, matchedRow.id))

    recordActivity(db, {
      category: 'Gmail IMAP',
      action: 'reply_detected',
      message: `Detected reply from ${replyFrom} matching "${matchedRow.subject}".`,
      status: 'success',
      metadata: {
        emailId: matchedRow.id,
        replyMessageId: replyMsgId || null,
        replyFrom,
      },
    })
  }

  recordActivity(db, {
    category: 'Gmail IMAP',
    action: 'replies_synced',
    message: `Synced read-only Gmail inbox (${(inboxMessages || []).length} message(s) checked, ${newRepliesCount} new reply/replies matched).`,
    status: newRepliesCount > 0 ? 'success' : 'info',
    metadata: {
      checkedMessages: (inboxMessages || []).length,
      newRepliesCount,
    },
  })

  return {
    checkedMessages: (inboxMessages || []).length,
    newRepliesCount,
    updatedEmails,
  }
}
