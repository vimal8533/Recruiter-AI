import fs from 'node:fs'
import path from 'node:path'
import { AppError } from '../middleware/errorHandler.js'
import {
  DEFAULT_RESUME_UPLOAD_DIR,
  persistValidatedResume,
  removeResumeFile,
} from '../middleware/upload.js'
import { recordActivity } from './activityLogService.js'
import { parseJsonArrayColumn } from './constants.js'
import { extractFactualResumeProfile, extractResumeText } from './resumeParserService.js'

function applyResumeProfileFallback(payload, resumeText) {
  if (!resumeText) return payload
  const extracted = extractFactualResumeProfile(resumeText)
  return {
    ...payload,
    skills:
      Array.isArray(payload.skills) && payload.skills.length > 0
        ? payload.skills
        : extracted.skills,
    experience: payload.experience || extracted.experience,
    targetRoles:
      Array.isArray(payload.targetRoles) && payload.targetRoles.length > 0
        ? payload.targetRoles
        : extracted.targetRoles,
    workAuthorization: payload.workAuthorization || extracted.workAuthorization,
  }
}

function formatCandidate(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    linkedinUrl: row.linkedin_url,
    location: row.location,
    experience: row.experience,
    skills: parseJsonArrayColumn(row.skills),
    targetRoles: parseJsonArrayColumn(row.target_roles),
    workAuthorization: row.work_authorization,
    relocation: row.relocation,
    availability: row.availability,
    resumeText: row.resume_text || '',
    hasResumeText: Boolean(row.resume_text && row.resume_text.trim()),
    resume: row.resume_stored_name
      ? {
          originalName: row.resume_original_name,
          mimeType: row.resume_mime_type,
          size: row.resume_size,
          downloadPath: `/api/candidates/${row.id}/resume`,
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listCandidates(db, { q = '' } = {}) {
  const trimmed = (q || '').trim().toLowerCase()
  const rows = trimmed
    ? db
        .prepare(
          `SELECT * FROM candidates
           WHERE LOWER(name) LIKE @q
              OR LOWER(email) LIKE @q
              OR LOWER(location) LIKE @q
              OR LOWER(skills) LIKE @q
              OR LOWER(target_roles) LIKE @q
              OR LOWER(work_authorization) LIKE @q
           ORDER BY id DESC`,
        )
        .all({ q: `%${trimmed}%` })
    : db.prepare('SELECT * FROM candidates ORDER BY id DESC').all()

  return rows.map(formatCandidate)
}

export function getCandidateById(db, id) {
  const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id)
  return row ? formatCandidate(row) : null
}

export async function createCandidate(
  db,
  payload,
  resumeFile = null,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  let resumeMeta = {
    resumeOriginalName: null,
    resumeStoredName: null,
    resumeMimeType: null,
    resumeSize: null,
  }
  let resumeText = ''

  if (resumeFile) {
    resumeMeta = persistValidatedResume(resumeFile, uploadDir)
    resumeText = await extractResumeText(
      resumeFile.buffer,
      resumeFile.originalname,
      resumeFile.mimetype,
    )
  }

  const enrichedPayload = applyResumeProfileFallback(payload, resumeText)

  try {
    const result = db
      .prepare(`
        INSERT INTO candidates (
          name, email, phone, linkedin_url, location, experience,
          skills, target_roles, work_authorization, relocation, availability,
          resume_original_name, resume_stored_name, resume_mime_type, resume_size, resume_text
        ) VALUES (
          @name, @email, @phone, @linkedin_url, @location, @experience,
          @skills, @target_roles, @work_authorization, @relocation, @availability,
          @resume_original_name, @resume_stored_name, @resume_mime_type, @resume_size, @resume_text
        )
      `)
      .run({
        name: enrichedPayload.name,
        email: enrichedPayload.email,
        phone: enrichedPayload.phone,
        linkedin_url: enrichedPayload.linkedinUrl,
        location: enrichedPayload.location,
        experience: enrichedPayload.experience,
        skills: JSON.stringify(enrichedPayload.skills || []),
        target_roles: JSON.stringify(enrichedPayload.targetRoles || []),
        work_authorization: enrichedPayload.workAuthorization,
        relocation: enrichedPayload.relocation,
        availability: enrichedPayload.availability,
        resume_original_name: resumeMeta.resumeOriginalName,
        resume_stored_name: resumeMeta.resumeStoredName,
        resume_mime_type: resumeMeta.resumeMimeType,
        resume_size: resumeMeta.resumeSize,
        resume_text: resumeText,
      })

    const created = getCandidateById(db, Number(result.lastInsertRowid))

    recordActivity(db, {
      category: 'Candidates',
      action: 'candidate_created',
      message: `Added candidate "${created.name}" (${created.email})${created.resume ? ' with resume' : ''}.`,
      status: 'success',
      metadata: { candidateId: created.id },
    })

    return created
  } catch (err) {
    if (resumeMeta.resumeStoredName) {
      removeResumeFile(resumeMeta.resumeStoredName, uploadDir)
    }
    throw err
  }
}

export async function updateCandidate(
  db,
  id,
  payload,
  resumeFile = null,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const existingRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id)
  if (!existingRow) {
    throw new AppError(`Candidate ${id} not found.`, 404)
  }

  let newResumeMeta = null
  let newResumeText = null
  if (resumeFile) {
    newResumeMeta = persistValidatedResume(resumeFile, uploadDir)
    newResumeText = await extractResumeText(
      resumeFile.buffer,
      resumeFile.originalname,
      resumeFile.mimetype,
    )
  }

  const effectiveResumeText =
    newResumeText !== null ? newResumeText : existingRow.resume_text || ''
  const enrichedPayload = applyResumeProfileFallback(payload, effectiveResumeText)

  try {
    db.prepare(`
      UPDATE candidates
      SET name = @name,
          email = @email,
          phone = @phone,
          linkedin_url = @linkedin_url,
          location = @location,
          experience = @experience,
          skills = @skills,
          target_roles = @target_roles,
          work_authorization = @work_authorization,
          relocation = @relocation,
          availability = @availability,
          resume_original_name = @resume_original_name,
          resume_stored_name = @resume_stored_name,
          resume_mime_type = @resume_mime_type,
          resume_size = @resume_size,
          resume_text = @resume_text,
          updated_at = datetime('now')
      WHERE id = @id
    `).run({
      id,
      name: enrichedPayload.name,
      email: enrichedPayload.email,
      phone: enrichedPayload.phone,
      linkedin_url: enrichedPayload.linkedinUrl,
      location: enrichedPayload.location,
      experience: enrichedPayload.experience,
      skills: JSON.stringify(enrichedPayload.skills || []),
      target_roles: JSON.stringify(enrichedPayload.targetRoles || []),
      work_authorization: enrichedPayload.workAuthorization,
      relocation: enrichedPayload.relocation,
      availability: enrichedPayload.availability,
      resume_original_name: newResumeMeta
        ? newResumeMeta.resumeOriginalName
        : existingRow.resume_original_name,
      resume_stored_name: newResumeMeta
        ? newResumeMeta.resumeStoredName
        : existingRow.resume_stored_name,
      resume_mime_type: newResumeMeta
        ? newResumeMeta.resumeMimeType
        : existingRow.resume_mime_type,
      resume_size: newResumeMeta
        ? newResumeMeta.resumeSize
        : existingRow.resume_size,
      resume_text: effectiveResumeText,
    })

    if (newResumeMeta && existingRow.resume_stored_name) {
      removeResumeFile(existingRow.resume_stored_name, uploadDir)
    }

    const updated = getCandidateById(db, id)

    recordActivity(db, {
      category: 'Candidates',
      action: 'candidate_updated',
      message: `Updated candidate profile "${updated.name}".`,
      status: 'info',
      metadata: { candidateId: id },
    })

    return updated
  } catch (err) {
    if (newResumeMeta?.resumeStoredName) {
      removeResumeFile(newResumeMeta.resumeStoredName, uploadDir)
    }
    throw err
  }
}

export function deleteCandidate(
  db,
  id,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const existingRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id)
  if (!existingRow) {
    return false
  }

  const result = db.prepare('DELETE FROM candidates WHERE id = ?').run(id)
  if (result.changes > 0) {
    if (existingRow.resume_stored_name) {
      removeResumeFile(existingRow.resume_stored_name, uploadDir)
    }
    recordActivity(db, {
      category: 'Candidates',
      action: 'candidate_deleted',
      message: `Deleted candidate profile "${existingRow.name}".`,
      status: 'info',
      metadata: { candidateId: id },
    })
  }

  return result.changes > 0
}

export function getCandidateResumeDownload(
  db,
  id,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const row = db
    .prepare(
      'SELECT id, resume_original_name, resume_stored_name, resume_mime_type FROM candidates WHERE id = ?',
    )
    .get(id)

  if (!row) {
    throw new AppError(`Candidate ${id} not found.`, 404)
  }

  if (!row.resume_stored_name) {
    throw new AppError('No resume uploaded for this candidate.', 404)
  }

  const filePath = path.join(
    path.resolve(uploadDir),
    path.basename(row.resume_stored_name),
  )

  if (!fs.existsSync(filePath)) {
    throw new AppError('Stored resume file could not be found on disk.', 404)
  }

  return {
    filePath,
    originalName: row.resume_original_name || 'resume',
    mimeType: row.resume_mime_type || 'application/octet-stream',
  }
}
