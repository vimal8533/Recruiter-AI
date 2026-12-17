import fs from 'node:fs'
import path from 'node:path'
import { AppError } from '../middleware/errorHandler.js'
import { DEFAULT_RESUME_UPLOAD_DIR } from '../middleware/upload.js'
import { recordActivity } from './activityLogService.js'
import { getCandidateById } from './candidateService.js'
import { parseJsonArrayColumn } from './constants.js'
import {
  extractResumeProfileWithGemini,
  generateCustomizedResumeWithGemini,
  matchCandidateToJobPostsWithGemini,
} from './geminiService.js'
import { getPostById, listPosts } from './postService.js'
import {
  exportResumeAsDocxBuffer,
  exportResumeAsPdfBuffer,
  extractFactualResumeProfile,
  extractResumeText,
} from './resumeParserService.js'

function formatMatchRow(row) {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    jobPostId: row.job_post_id,
    jobTitle: row.job_title,
    agency: row.job_agency,
    classification: row.job_classification || row.job_contract_type,
    location: row.job_location,
    isUsBased: Boolean(row.job_is_us_based),
    sourceUrl: row.job_source_url || null,
    matchScore: row.match_score,
    matchedSkills: parseJsonArrayColumn(row.matched_skills),
    missingSkills: parseJsonArrayColumn(row.missing_skills),
    eligibilityStatus: row.eligibility_status,
    rationale: row.rationale,
    aiModel: row.ai_model || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function formatCustomizedResumeRow(row) {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    jobPostId: row.job_post_id || null,
    jobTitle: row.job_title || null,
    versionNumber: row.version_number,
    title: row.title,
    content: row.content,
    aiModel: row.ai_model || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function ensureCandidateResumeText(
  db,
  candidateId,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  let candidate = getCandidateById(db, candidateId)
  if (!candidate) {
    throw new AppError(`Candidate ${candidateId} not found.`, 404)
  }

  if (!candidate.resumeText && candidate.resume) {
    const rawRow = db
      .prepare(
        'SELECT resume_stored_name, resume_original_name, resume_mime_type FROM candidates WHERE id = ?',
      )
      .get(candidateId)

    if (rawRow?.resume_stored_name) {
      const filePath = path.join(
        path.resolve(uploadDir),
        path.basename(rawRow.resume_stored_name),
      )
      if (fs.existsSync(filePath)) {
        const buffer = fs.readFileSync(filePath)
        const extracted = await extractResumeText(
          buffer,
          rawRow.resume_original_name,
          rawRow.resume_mime_type,
        )
        if (extracted) {
          db.prepare('UPDATE candidates SET resume_text = ? WHERE id = ?').run(
            extracted,
            candidateId,
          )
          candidate = getCandidateById(db, candidateId)
        }
      }
    }
  }

  if (
    candidate.resumeText &&
    (candidate.skills.length === 0 ||
      !candidate.experience ||
      candidate.targetRoles.length === 0 ||
      !candidate.workAuthorization)
  ) {
    const factual = extractFactualResumeProfile(candidate.resumeText)
    const nextSkills =
      candidate.skills.length > 0 ? candidate.skills : factual.skills
    const nextExperience = candidate.experience || factual.experience
    const nextTargetRoles =
      candidate.targetRoles.length > 0
        ? candidate.targetRoles
        : factual.targetRoles
    const nextWorkAuth =
      candidate.workAuthorization || factual.workAuthorization

    const changed =
      (candidate.skills.length === 0 && nextSkills.length > 0) ||
      (!candidate.experience && Boolean(nextExperience)) ||
      (candidate.targetRoles.length === 0 && nextTargetRoles.length > 0) ||
      (!candidate.workAuthorization && Boolean(nextWorkAuth))

    if (changed) {
      db.prepare(`
        UPDATE candidates
        SET skills = @skills,
            experience = @experience,
            target_roles = @target_roles,
            work_authorization = @work_authorization,
            updated_at = datetime('now')
        WHERE id = @id
      `).run({
        id: candidateId,
        skills: JSON.stringify(nextSkills),
        experience: nextExperience,
        target_roles: JSON.stringify(nextTargetRoles),
        work_authorization: nextWorkAuth,
      })
      candidate = getCandidateById(db, candidateId)
    }
  }

  return candidate
}

export function listCandidateMatches(db, candidateId) {
  const candidate = getCandidateById(db, candidateId)
  if (!candidate) {
    throw new AppError(`Candidate ${candidateId} not found.`, 404)
  }

  const rows = db
    .prepare(`
      SELECT
        m.*,
        p.title AS job_title,
        p.agency AS job_agency,
        p.classification AS job_classification,
        p.contract_type AS job_contract_type,
        p.location AS job_location,
        p.is_us_based AS job_is_us_based,
        p.source_url AS job_source_url
      FROM candidate_job_matches m
      INNER JOIN job_posts p ON p.id = m.job_post_id
      WHERE m.candidate_id = ?
        AND p.is_sample = 0
        AND p.is_test_data = 0
      ORDER BY m.match_score DESC, m.id DESC
    `)
    .all(candidateId)

  return rows.map(formatMatchRow)
}

export async function runCandidateJobMatching(
  db,
  candidateId,
  geminiOptions = {},
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
  matchOptions = {},
) {
  const candidate = await ensureCandidateResumeText(db, candidateId, uploadDir)
  const limit = Number.isInteger(matchOptions.limit) ? matchOptions.limit : 20
  const allLivePosts = listPosts(db, {
    includeSample: false,
    c2cOnly: Boolean(matchOptions.c2cOnly),
    usOnly: Boolean(matchOptions.usOnly),
  })
  const posts = allLivePosts
    .filter(
      (post) =>
        post.classification !== 'Bench Sales' &&
        post.classification !== 'Hotlist',
    )
    .slice(0, limit)

  if (posts.length === 0) {
    return {
      candidateId,
      candidate,
      totalPostsEvaluated: 0,
      matches: [],
      message:
        'No live discovered hiring job posts available yet. Import or discover jobs on Find Posts first.',
    }
  }

  let result
  try {
    result = await matchCandidateToJobPostsWithGemini(
      { candidate, posts },
      geminiOptions,
    )
  } catch (err) {
    recordActivity(db, {
      category: 'Matching',
      action: 'candidate_match_failed',
      message: err.message || 'Candidate-to-job matching failed.',
      status: 'error',
      metadata: { candidateId },
    })
    throw err
  }

  const upsertStmt = db.prepare(`
    INSERT INTO candidate_job_matches (
      candidate_id, job_post_id, match_score, matched_skills,
      missing_skills, eligibility_status, rationale, ai_model, updated_at
    ) VALUES (
      @candidate_id, @job_post_id, @match_score, @matched_skills,
      @missing_skills, @eligibility_status, @rationale, @ai_model, datetime('now')
    )
    ON CONFLICT(candidate_id, job_post_id) DO UPDATE SET
      match_score = excluded.match_score,
      matched_skills = excluded.matched_skills,
      missing_skills = excluded.missing_skills,
      eligibility_status = excluded.eligibility_status,
      rationale = excluded.rationale,
      ai_model = excluded.ai_model,
      updated_at = datetime('now')
  `)

  const saveTx = db.transaction(() => {
    for (const match of result.matches) {
      upsertStmt.run({
        candidate_id: candidateId,
        job_post_id: match.jobPostId,
        match_score: match.matchScore,
        matched_skills: JSON.stringify(match.matchedSkills),
        missing_skills: JSON.stringify(match.missingSkills),
        eligibility_status: match.eligibilityStatus,
        rationale: match.rationale,
        ai_model: result.aiModel,
      })
    }
  })

  saveTx()

  const savedMatches = listCandidateMatches(db, candidateId)

  recordActivity(db, {
    category: 'Matching',
    action: 'candidate_jobs_matched',
    message: `Matched candidate "${candidate.name}" against ${posts.length} live job post(s) using ${result.aiModel}.`,
    status: 'success',
    metadata: {
      candidateId,
      postsEvaluated: posts.length,
      matchesStored: savedMatches.length,
    },
  })

  return {
    candidateId,
    candidate,
    totalPostsEvaluated: posts.length,
    aiModel: result.aiModel,
    aiMeta: result.aiMeta || null,
    matches: savedMatches,
    message: `Evaluated ${posts.length} live job post(s) for ${candidate.name}.`,
  }
}

export async function extractCandidateResumeProfileWithAi(
  db,
  candidateId,
  geminiOptions = {},
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const candidate = await ensureCandidateResumeText(db, candidateId, uploadDir)
  if (!candidate.resumeText || !candidate.resumeText.trim()) {
    throw new AppError(
      'No extractable text found in the uploaded resume PDF/DOCX.',
      400,
    )
  }

  let extracted
  try {
    extracted = await extractResumeProfileWithGemini(
      { resumeText: candidate.resumeText },
      geminiOptions,
    )
  } catch (err) {
    recordActivity(db, {
      category: 'Resume AI',
      action: 'resume_extraction_failed',
      message: err.message || 'AI resume profile extraction failed.',
      status: 'error',
      metadata: { candidateId },
    })
    throw err
  }

  const nextSkills =
    candidate.skills.length > 0 ? candidate.skills : extracted.skills
  const nextExperience = candidate.experience || extracted.experience
  const nextTargetRoles =
    candidate.targetRoles.length > 0
      ? candidate.targetRoles
      : extracted.targetRoles
  const nextWorkAuth =
    candidate.workAuthorization || extracted.workAuthorization

  db.prepare(`
    UPDATE candidates
    SET skills = @skills,
        experience = @experience,
        target_roles = @target_roles,
        work_authorization = @work_authorization,
        updated_at = datetime('now')
    WHERE id = @id
  `).run({
    id: candidateId,
    skills: JSON.stringify(nextSkills),
    experience: nextExperience,
    target_roles: JSON.stringify(nextTargetRoles),
    work_authorization: nextWorkAuth,
  })

  const updated = getCandidateById(db, candidateId)

  recordActivity(db, {
    category: 'Resume AI',
    action: 'resume_extracted_ai',
    message: `Extracted factual resume profile for "${updated.name}" using ${extracted.aiModel}.`,
    status: 'success',
    metadata: {
      candidateId,
      aiModel: extracted.aiModel,
      retriesAttempted: extracted.aiMeta?.retriesAttempted || 0,
    },
  })

  return {
    candidate: updated,
    extracted,
    aiModel: extracted.aiModel,
    aiMeta: extracted.aiMeta || null,
  }
}

export function listCustomizedResumes(db, candidateId) {
  const candidate = getCandidateById(db, candidateId)
  if (!candidate) {
    throw new AppError(`Candidate ${candidateId} not found.`, 404)
  }

  const rows = db
    .prepare(`
      SELECT cr.*, p.title AS job_title
      FROM customized_resumes cr
      LEFT JOIN job_posts p ON p.id = cr.job_post_id
      WHERE cr.candidate_id = ?
      ORDER BY cr.version_number DESC, cr.id DESC
    `)
    .all(candidateId)

  return rows.map(formatCustomizedResumeRow)
}

export function getCustomizedResumeById(db, candidateId, resumeId) {
  const row = db
    .prepare(`
      SELECT cr.*, p.title AS job_title
      FROM customized_resumes cr
      LEFT JOIN job_posts p ON p.id = cr.job_post_id
      WHERE cr.id = ? AND cr.candidate_id = ?
    `)
    .get(resumeId, candidateId)

  return row ? formatCustomizedResumeRow(row) : null
}

export async function generateAndSaveCustomizedResume(
  db,
  candidateId,
  { jobPostId },
  geminiOptions = {},
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const candidate = await ensureCandidateResumeText(db, candidateId, uploadDir)
  const post = getPostById(db, jobPostId)
  if (!post) {
    throw new AppError(`Job post ${jobPostId} not found.`, 404)
  }

  if (post.isSample || post.isTestData) {
    throw new AppError(
      'Cannot customize resume for Sample or Test Data job posts.',
      403,
    )
  }

  const existingMatch = db
    .prepare(
      'SELECT * FROM candidate_job_matches WHERE candidate_id = ? AND job_post_id = ?',
    )
    .get(candidateId, jobPostId)

  const matchContext = existingMatch
    ? {
        matchedSkills: parseJsonArrayColumn(existingMatch.matched_skills),
        missingSkills: parseJsonArrayColumn(existingMatch.missing_skills),
      }
    : null

  let generated
  try {
    generated = await generateCustomizedResumeWithGemini(
      { candidate, post, match: matchContext },
      geminiOptions,
    )
  } catch (err) {
    recordActivity(db, {
      category: 'Resume AI',
      action: 'resume_customization_failed',
      message: err.message || 'Resume customization failed.',
      status: 'error',
      metadata: { candidateId, jobPostId },
    })
    throw err
  }

  const maxRow = db
    .prepare(
      'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM customized_resumes WHERE candidate_id = ?',
    )
    .get(candidateId)
  const nextVersion = Number(maxRow.max_ver) + 1

  const result = db
    .prepare(`
      INSERT INTO customized_resumes (
        candidate_id, job_post_id, version_number, title, content, ai_model
      ) VALUES (
        @candidate_id, @job_post_id, @version_number, @title, @content, @ai_model
      )
    `)
    .run({
      candidate_id: candidateId,
      job_post_id: jobPostId,
      version_number: nextVersion,
      title: generated.title,
      content: generated.content,
      ai_model: generated.aiModel,
    })

  const saved = getCustomizedResumeById(
    db,
    candidateId,
    Number(result.lastInsertRowid),
  )

  recordActivity(db, {
    category: 'Resume AI',
    action: 'resume_customized',
    message: `Generated ATS-friendly resume v${saved.versionNumber} for ${candidate.name} targeting "${post.title}" (original resume preserved).`,
    status: 'success',
    metadata: {
      candidateId,
      jobPostId,
      resumeId: saved.id,
      versionNumber: saved.versionNumber,
    },
  })

  return {
    ...saved,
    aiMeta: generated.aiMeta || null,
  }
}

export function updateCustomizedResume(db, candidateId, resumeId, { title, content }) {
  const existing = getCustomizedResumeById(db, candidateId, resumeId)
  if (!existing) {
    throw new AppError(`Customized resume ${resumeId} not found.`, 404)
  }

  db.prepare(`
    UPDATE customized_resumes
    SET title = ?,
        content = ?,
        updated_at = datetime('now')
    WHERE id = ? AND candidate_id = ?
  `).run(title.trim(), content.trim(), resumeId, candidateId)

  const updated = getCustomizedResumeById(db, candidateId, resumeId)

  recordActivity(db, {
    category: 'Resume AI',
    action: 'resume_updated',
    message: `Updated customized resume v${updated.versionNumber} ("${updated.title}").`,
    status: 'info',
    metadata: { candidateId, resumeId },
  })

  return updated
}

export async function exportCustomizedResumeFile(
  db,
  candidateId,
  resumeId,
  format,
) {
  const normalizedFormat = String(format || 'pdf').trim().toLowerCase()
  if (!['pdf', 'docx'].includes(normalizedFormat)) {
    throw new AppError("Export format must be 'pdf' or 'docx'.", 400)
  }

  const candidate = getCandidateById(db, candidateId)
  if (!candidate) {
    throw new AppError(`Candidate ${candidateId} not found.`, 404)
  }

  const resume = getCustomizedResumeById(db, candidateId, resumeId)
  if (!resume) {
    throw new AppError(`Customized resume ${resumeId} not found.`, 404)
  }

  const safeBase = `${candidate.name}-${resume.title}-v${resume.versionNumber}`
    .replace(/[^\w-]+/g, '_')
    .slice(0, 80)

  const buffer =
    normalizedFormat === 'pdf'
      ? await exportResumeAsPdfBuffer({
          title: resume.title,
          content: resume.content,
        })
      : await exportResumeAsDocxBuffer({
          title: resume.title,
          content: resume.content,
        })

  const mimeType =
    normalizedFormat === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

  recordActivity(db, {
    category: 'Resume AI',
    action: 'resume_exported',
    message: `Exported customized resume v${resume.versionNumber} for ${candidate.name} as ${normalizedFormat.toUpperCase()}.`,
    status: 'info',
    metadata: { candidateId, resumeId, format: normalizedFormat },
  })

  return {
    buffer,
    fileName: `${safeBase}.${normalizedFormat}`,
    mimeType,
  }
}
