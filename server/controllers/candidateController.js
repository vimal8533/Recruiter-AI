import { AppError } from '../middleware/errorHandler.js'
import { DEFAULT_RESUME_UPLOAD_DIR } from '../middleware/upload.js'
import {
  validateCandidateMatchPayload,
  validateCandidatePayload,
  validateCustomizeResumePayload,
  validateIdParam,
  validateUpdateCustomizedResumePayload,
} from '../middleware/validation.js'
import {
  exportCustomizedResumeFile,
  extractCandidateResumeProfileWithAi,
  generateAndSaveCustomizedResume,
  listCandidateMatches,
  listCustomizedResumes,
  runCandidateJobMatching,
  updateCustomizedResume,
} from '../services/candidateMatchingService.js'
import {
  createCandidate,
  deleteCandidate,
  getCandidateById,
  getCandidateResumeDownload,
  listCandidates,
  updateCandidate,
} from '../services/candidateService.js'

export function createCandidateController(db, options = {}) {
  const uploadDir = options.uploadDir || DEFAULT_RESUME_UPLOAD_DIR

  return {
    list(req, res) {
      const q = typeof req.query.q === 'string' ? req.query.q : ''
      const candidates = listCandidates(db, { q })
      res.status(200).json({
        candidates,
        total: candidates.length,
      })
    },

    getById(req, res) {
      const id = validateIdParam(req.params.id)
      const candidate = getCandidateById(db, id)
      if (!candidate) {
        throw new AppError(`Candidate ${id} not found.`, 404)
      }
      res.status(200).json({ candidate })
    },

    async create(req, res) {
      const payload = validateCandidatePayload(req.body)
      const candidate = await createCandidate(
        db,
        payload,
        req.file || null,
        uploadDir,
      )
      res.status(201).json({ candidate })
    },

    async update(req, res) {
      const id = validateIdParam(req.params.id)
      const payload = validateCandidatePayload(req.body)
      const candidate = await updateCandidate(
        db,
        id,
        payload,
        req.file || null,
        uploadDir,
      )
      res.status(200).json({ candidate })
    },

    remove(req, res) {
      const id = validateIdParam(req.params.id)
      const deleted = deleteCandidate(db, id, uploadDir)
      if (!deleted) {
        throw new AppError(`Candidate ${id} not found.`, 404)
      }
      res.status(200).json({ deleted: true, id })
    },

    downloadResume(req, res) {
      const id = validateIdParam(req.params.id)
      const resume = getCandidateResumeDownload(db, id, uploadDir)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Type', resume.mimeType)
      res.download(resume.filePath, resume.originalName)
    },

    listMatches(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const matches = listCandidateMatches(db, candidateId)
      res.status(200).json({ matches, total: matches.length })
    },

    async runMatch(req, res) {
      const matchOptions = validateCandidateMatchPayload(req.params.id, req.body)
      const result = await runCandidateJobMatching(
        db,
        matchOptions.candidateId,
        options.gemini,
        uploadDir,
        matchOptions,
      )
      res.status(200).json(result)
    },

    listResumes(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const resumes = listCustomizedResumes(db, candidateId)
      res.status(200).json({ resumes, total: resumes.length })
    },

    async generateResume(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const { jobPostId } = validateCustomizeResumePayload(req.body)
      const generated = await generateAndSaveCustomizedResume(
        db,
        candidateId,
        { jobPostId },
        options.gemini,
        uploadDir,
      )
      const { aiMeta, ...resume } = generated
      res.status(201).json({ resume, aiMeta: aiMeta || null })
    },

    async extractResumeAi(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const result = await extractCandidateResumeProfileWithAi(
        db,
        candidateId,
        options.gemini,
        uploadDir,
      )
      res.status(200).json(result)
    },

    updateResume(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const resumeId = validateIdParam(req.params.resumeId)
      const payload = validateUpdateCustomizedResumePayload(req.body)
      const resume = updateCustomizedResume(db, candidateId, resumeId, payload)
      res.status(200).json({ resume })
    },

    async exportResume(req, res) {
      const candidateId = validateIdParam(req.params.id)
      const resumeId = validateIdParam(req.params.resumeId)
      const format = req.query.format || 'pdf'
      const exported = await exportCustomizedResumeFile(
        db,
        candidateId,
        resumeId,
        format,
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Type', exported.mimeType)
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${exported.fileName}"`,
      )
      res.status(200).send(exported.buffer)
    },
  }
}
