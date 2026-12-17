import { AppError } from '../middleware/errorHandler.js'
import {
  validateGenerateDraftPayload,
  validateIdParam,
  validateRejectDraftPayload,
  validateSaveDraftPayload,
  validateUpdateDraftPayload,
} from '../middleware/validation.js'
import {
  getGmailConnectionStatus,
  sendOwnerTestEmail,
  testGmailConnection,
  updateGmailPreferences,
} from '../services/gmailService.js'
import {
  approveEmailDraft,
  deleteEmailDraft,
  generateEmailDraft,
  generateFollowUpDraft,
  getOutreachEligibility,
  listFollowUpEligibleEmails,
  listSavedDrafts,
  rejectEmailDraft,
  saveEmailDraft,
  sendApprovedEmailDraft,
  syncGmailReplies,
  updateEmailDraft,
  validateOutreachTarget,
} from '../services/outreachService.js'

export function createOutreachController(db, options = {}) {
  return {
    getStatus(_req, res) {
      const result = getOutreachEligibility(db, options.gmail)
      res.status(200).json(result)
    },

    getGmailStatus(_req, res) {
      const gmail = getGmailConnectionStatus(db, options.gmail)
      res.status(200).json({ gmail })
    },

    updateGmailSettings(req, res) {
      const gmail = updateGmailPreferences(db, req.body || {}, options.gmail)
      res.status(200).json({ gmail })
    },

    async testGmailConnection(_req, res) {
      const gmail = await testGmailConnection(db, options.gmail)
      res.status(200).json({ gmail })
    },

    async sendOwnerTestEmail(req, res) {
      const result = await sendOwnerTestEmail(
        db,
        { recipient: req.body?.recipient },
        options.gmail,
      )
      res.status(200).json(result)
    },

    validateTarget(req, res) {
      const result = validateOutreachTarget(db, req.body || {})
      res.status(200).json(result)
    },

    listDrafts(_req, res) {
      const drafts = listSavedDrafts(db)
      const gmailStatus = getGmailConnectionStatus(db, options.gmail)
      res.status(200).json({
        drafts,
        total: drafts.length,
        sendingEnabled: gmailStatus.sendingEnabled,
      })
    },

    async generateDraft(req, res) {
      const payload = validateGenerateDraftPayload(req.body)
      const draft = await generateEmailDraft(db, payload, options.gemini)
      res.status(200).json({ draft })
    },

    saveDraft(req, res) {
      const payload = validateSaveDraftPayload(req.body)
      const draft = saveEmailDraft(db, payload)
      res.status(201).json({ draft })
    },

    updateDraft(req, res) {
      const id = validateIdParam(req.params.id)
      const payload = validateUpdateDraftPayload(req.body)
      const draft = updateEmailDraft(db, id, payload)
      res.status(200).json({ draft })
    },

    approveDraft(req, res) {
      const id = validateIdParam(req.params.id)
      const draft = approveEmailDraft(db, id)
      const gmailStatus = getGmailConnectionStatus(db, options.gmail)
      res.status(200).json({ draft, sendingEnabled: gmailStatus.sendingEnabled })
    },

    async sendDraft(req, res) {
      const draftId = validateIdParam(req.params.id)
      const email = await sendApprovedEmailDraft(
        db,
        {
          draftId,
          subject: req.body?.subject,
          body: req.body?.body,
          cc: req.body?.cc,
          bcc: req.body?.bcc,
          customizedResumeId: req.body?.customizedResumeId,
          approved: Boolean(req.body?.approved),
        },
        {
          gmail: options.gmail,
          uploadDir: options.uploadDir,
        },
      )
      res.status(200).json({ draft: email, sent: true })
    },

    async sendDirect(req, res) {
      const email = await sendApprovedEmailDraft(
        db,
        {
          ...(req.body || {}),
          approved: Boolean(req.body?.approved),
        },
        {
          gmail: options.gmail,
          uploadDir: options.uploadDir,
        },
      )
      res.status(200).json({ draft: email, sent: true })
    },

    listFollowUps(_req, res) {
      const followUps = listFollowUpEligibleEmails(db, options.gmail)
      res.status(200).json({ followUps, total: followUps.length })
    },

    async generateFollowUp(req, res) {
      const parentId = validateIdParam(req.params.id)
      const draft = await generateFollowUpDraft(
        db,
        parentId,
        { candidateNote: req.body?.candidateNote },
        { gemini: options.gemini, ...(options.gmail || {}) },
      )
      res.status(201).json({ draft })
    },

    async syncReplies(_req, res) {
      const result = await syncGmailReplies(db, { gmail: options.gmail })
      res.status(200).json(result)
    },

    rejectDraft(req, res) {
      const id = validateIdParam(req.params.id)
      const { reason } = validateRejectDraftPayload(req.body)
      const draft = rejectEmailDraft(db, id, { reason })
      res.status(200).json({ draft, sendingEnabled: false })
    },

    deleteDraft(req, res) {
      const id = validateIdParam(req.params.id)
      const deleted = deleteEmailDraft(db, id)
      if (!deleted) {
        throw new AppError(`Email draft ${id} not found.`, 404)
      }
      res.status(200).json({ deleted: true, id })
    },
  }
}
