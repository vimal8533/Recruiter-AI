import crypto from 'node:crypto'
import { AppError } from '../middleware/errorHandler.js'
import { recordActivity } from './activityLogService.js'
import {
  determineClassificationFromSource,
  hasUsLocationEvidence,
  isBenchMarketingOrHotlist,
  isRoleRelevantToKeyword,
} from './classificationRules.js'
import { parseJsonArrayColumn } from './constants.js'
import {
  assessEmailDeliverability,
  classifyOutreachStatus,
  detectTestDataMarker,
} from './testDataClassifier.js'

function formatPost(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    authorName: row.author_name,
    agency: row.agency,
    contractType: row.contract_type,
    classification: row.classification || row.contract_type,
    employmentType: row.employment_type || row.contract_type,
    requiredSkills: parseJsonArrayColumn(row.required_skills),
    keywords: parseJsonArrayColumn(row.keywords),
    location: row.location,
    recruiterEmail: row.recruiter_email || null,
    emailDeliverable: Boolean(row.email_deliverable),
    sourceUrl: row.source_url || null,
    aiProvider: row.ai_provider || null,
    revalidationNote: row.revalidation_note || null,
    isUsBased: Boolean(row.is_us_based),
    source: row.source,
    isSample: Boolean(row.is_sample),
    isTestData: Boolean(row.is_test_data),
    postedAt: row.posted_at,
    createdAt: row.created_at,
  }
}

export function normalizePostHash(postText) {
  const normalized = postText.trim().replace(/\s+/g, ' ').toLowerCase()
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

export function normalizeSourceUrl(sourceUrl) {
  if (!sourceUrl || typeof sourceUrl !== 'string') return null
  const trimmed = sourceUrl.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    url.hash = ''
    return url.toString()
  } catch {
    return trimmed
  }
}

export function listPosts(db, filters = {}) {
  const {
    q = '',
    keyword = '',
    keywords = [],
    last24Hours = false,
    usOnly = false,
    c2cOnly = false,
    includeSample = true,
  } = filters

  const conditions = []
  const params = {}

  if (!includeSample) {
    conditions.push('is_sample = 0 AND is_test_data = 0')
  }

  if (usOnly) {
    conditions.push('is_us_based = 1')
  }

  if (c2cOnly) {
    conditions.push("COALESCE(classification, contract_type) = 'C2C'")
  }

  if (last24Hours) {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    conditions.push('posted_at >= @cutoff')
    params.cutoff = cutoff
  }

  const trimmedQuery = q.trim().toLowerCase()
  if (trimmedQuery) {
    conditions.push(
      `(LOWER(title) LIKE @q OR LOWER(description) LIKE @q OR LOWER(agency) LIKE @q OR LOWER(author_name) LIKE @q OR LOWER(location) LIKE @q OR LOWER(keywords) LIKE @q OR LOWER(required_skills) LIKE @q OR LOWER(COALESCE(classification, '')) LIKE @q)`,
    )
    params.q = `%${trimmedQuery}%`
  }

  const keywordList = [
    ...(keyword ? [keyword] : []),
    ...(Array.isArray(keywords) ? keywords : []),
  ]
    .map((item) => item.trim())
    .filter(Boolean)

  if (keywordList.length > 0) {
    const keywordClauses = keywordList.map((kw, index) => {
      const key = `kw_${index}`
      const sqlTerm =
        kw.toLowerCase() === 'java developer' ? 'java' : kw.toLowerCase()
      params[key] = `%${sqlTerm}%`
      return `(LOWER(keywords) LIKE @${key} OR LOWER(required_skills) LIKE @${key} OR LOWER(title) LIKE @${key} OR LOWER(description) LIKE @${key} OR LOWER(contract_type) LIKE @${key} OR LOWER(COALESCE(classification, '')) LIKE @${key})`
    })
    conditions.push(`(${keywordClauses.join(' OR ')})`)
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const rows = db
    .prepare(
      `SELECT * FROM job_posts ${whereClause} ORDER BY posted_at DESC, id DESC`,
    )
    .all(params)

  let formatted = rows.map(formatPost)

  if (c2cOnly) {
    formatted = formatted.filter(
      (post) =>
        !isBenchMarketingOrHotlist(
          post.description,
          post.title,
          post.classification,
        ),
    )
  }

  if (keywordList.length > 0) {
    formatted = formatted.filter((post) => {
      const combined = [
        post.description,
        post.classification,
        post.contractType,
        ...(post.keywords || []),
        ...(post.requiredSkills || []),
      ]
        .filter(Boolean)
        .join('\n')
      return keywordList.some((kw) =>
        isRoleRelevantToKeyword(combined, post.title, kw),
      )
    })
  }

  return formatted
}

export function getPostById(db, id) {
  const row = db.prepare('SELECT * FROM job_posts WHERE id = ?').get(id)
  return row ? formatPost(row) : null
}

export function createPost(db, payload) {
  const isTestData =
    Boolean(payload.isTestData) ||
    detectTestDataMarker([
      payload.title,
      payload.description,
      payload.authorName,
      payload.agency,
    ])
  const emailCheck = assessEmailDeliverability(payload.recruiterEmail || null)

  const stmt = db.prepare(`
    INSERT INTO job_posts (
      title, description, author_name, agency, contract_type,
      keywords, location, is_us_based, source, recruiter_email,
      is_sample, is_test_data, email_deliverable, posted_at
    ) VALUES (
      @title, @description, @author_name, @agency, @contract_type,
      @keywords, @location, @is_us_based, @source, @recruiter_email,
      @is_sample, @is_test_data, @email_deliverable, @posted_at
    )
  `)

  const result = stmt.run({
    title: payload.title.trim(),
    description: (payload.description || '').trim(),
    author_name: payload.authorName.trim(),
    agency: payload.agency.trim(),
    contract_type: payload.contractType.trim(),
    keywords: JSON.stringify(payload.keywords || []),
    location: payload.location.trim(),
    is_us_based: payload.isUsBased === false ? 0 : 1,
    source: payload.source || 'manual',
    recruiter_email: payload.recruiterEmail
      ? payload.recruiterEmail.trim().toLowerCase()
      : null,
    is_sample: payload.isSample ? 1 : 0,
    is_test_data: isTestData ? 1 : 0,
    email_deliverable: emailCheck.deliverable ? 1 : 0,
    posted_at: payload.postedAt || new Date().toISOString(),
  })

  return getPostById(db, Number(result.lastInsertRowid))
}

export function isDuplicatePost(db, { postText, sourceUrl = '' }) {
  const contentHash = normalizePostHash(postText)
  const normalizedUrl = normalizeSourceUrl(sourceUrl)

  const duplicateByHash = db
    .prepare('SELECT id, title FROM job_posts WHERE content_hash = ?')
    .get(contentHash)

  if (duplicateByHash) {
    return {
      duplicate: true,
      reason: 'content_hash',
      existingPost: duplicateByHash,
      contentHash,
      normalizedUrl,
    }
  }

  if (normalizedUrl) {
    const duplicateByUrl = db
      .prepare('SELECT id, title FROM job_posts WHERE source_url = ?')
      .get(normalizedUrl)

    if (duplicateByUrl) {
      return {
        duplicate: true,
        reason: 'source_url',
        existingPost: duplicateByUrl,
        contentHash,
        normalizedUrl,
      }
    }
  }

  return {
    duplicate: false,
    contentHash,
    normalizedUrl,
  }
}

export function importExtractedJobPost(
  db,
  {
    postText,
    sourceUrl,
    extracted,
    source = 'manual_import',
    postedAt = null,
    skipActivityLog = false,
  },
) {
  const dupCheck = isDuplicatePost(db, { postText, sourceUrl })
  const { contentHash, normalizedUrl } = dupCheck

  if (dupCheck.duplicate) {
    const message =
      dupCheck.reason === 'source_url'
        ? `Blocked duplicate post import for source URL (${normalizedUrl}).`
        : `Blocked duplicate post import matching "${dupCheck.existingPost.title}".`

    recordActivity(db, {
      category: 'Import',
      action: 'duplicate_blocked',
      message,
      status: 'warning',
      metadata: {
        existingPostId: dupCheck.existingPost.id,
        ...(normalizedUrl ? { sourceUrl: normalizedUrl } : {}),
      },
    })
    throw new AppError(
      dupCheck.reason === 'source_url'
        ? 'Duplicate job post detected. A post with this source URL has already been imported.'
        : 'Duplicate job post detected. This post content has already been imported.',
      409,
    )
  }

  const isTestData = detectTestDataMarker([
    postText,
    extracted.jobTitle,
    extracted.recruiterName,
    extracted.company,
  ])
  const outreach = classifyOutreachStatus({
    isSample: false,
    isTestData,
    email: extracted.recruiterEmail,
  })

  const combinedKeywords = Array.from(
    new Set([extracted.classification, ...extracted.requiredSkills]),
  )

  const insertTransaction = db.transaction(() => {
    const insertPost = db.prepare(`
      INSERT INTO job_posts (
        title, description, author_name, agency, contract_type,
        keywords, location, is_us_based, source, source_url, content_hash,
        recruiter_email, classification, employment_type, required_skills,
        raw_text, ai_provider, is_sample, is_test_data, email_deliverable, posted_at
      ) VALUES (
        @title, @description, @author_name, @agency, @contract_type,
        @keywords, @location, @is_us_based, @source, @source_url, @content_hash,
        @recruiter_email, @classification, @employment_type, @required_skills,
        @raw_text, @ai_provider, 0, @is_test_data, @email_deliverable, @posted_at
      )
    `)

    const postResult = insertPost.run({
      title: extracted.jobTitle,
      description: postText.trim().slice(0, 600),
      author_name: extracted.recruiterName || 'Not specified',
      agency: extracted.company || 'Not specified',
      contract_type: extracted.employmentType || extracted.classification,
      keywords: JSON.stringify(combinedKeywords),
      location:
        extracted.location ||
        (extracted.isUsBased ? 'United States (Unspecified)' : 'Not specified'),
      is_us_based: extracted.isUsBased ? 1 : 0,
      source: source || 'manual_import',
      source_url: normalizedUrl,
      content_hash: contentHash,
      recruiter_email: extracted.recruiterEmail,
      classification: extracted.classification,
      employment_type: extracted.employmentType,
      required_skills: JSON.stringify(extracted.requiredSkills),
      raw_text: postText.trim(),
      ai_provider: 'gemini',
      is_test_data: isTestData ? 1 : 0,
      email_deliverable: outreach.emailDeliverable ? 1 : 0,
      posted_at: postedAt || new Date().toISOString(),
    })

    let recruiterCreated = false
    if (extracted.recruiterEmail) {
      const existingRecruiter = db
        .prepare('SELECT id, is_test_data FROM recruiters WHERE email = ?')
        .get(extracted.recruiterEmail)

      const recruiterStatus = isTestData
        ? 'Test Data'
        : outreach.emailDeliverable
          ? 'Extracted'
          : 'Non-Deliverable'

      if (!existingRecruiter) {
        db.prepare(`
          INSERT INTO recruiters (
            name, role, company, email, location, is_us_based, keywords,
            status, is_sample, is_test_data, email_deliverable,
            outreach_blocked, outreach_block_reason
          ) VALUES (
            @name, @role, @company, @email, @location, @is_us_based, @keywords,
            @status, 0, @is_test_data, @email_deliverable,
            @outreach_blocked, @outreach_block_reason
          )
        `).run({
          name: extracted.recruiterName || 'Not specified',
          role: `${extracted.classification} Recruiter`,
          company: extracted.company || 'Not specified',
          email: extracted.recruiterEmail,
          location:
            extracted.location ||
            (extracted.isUsBased ? 'United States' : 'Not specified'),
          is_us_based: extracted.isUsBased ? 1 : 0,
          keywords: JSON.stringify(combinedKeywords),
          status: recruiterStatus,
          is_test_data: isTestData ? 1 : 0,
          email_deliverable: outreach.emailDeliverable ? 1 : 0,
          outreach_blocked: outreach.outreachBlocked ? 1 : 0,
          outreach_block_reason: outreach.outreachBlockReason,
        })
        recruiterCreated = true
      } else if (isTestData && !existingRecruiter.is_test_data) {
        db.prepare(`
          UPDATE recruiters
          SET is_test_data = 1,
              status = 'Test Data',
              outreach_blocked = 1,
              outreach_block_reason = @outreach_block_reason
          WHERE id = @id
        `).run({
          id: existingRecruiter.id,
          outreach_block_reason: outreach.outreachBlockReason,
        })
      }
    }

    const createdPost = getPostById(db, Number(postResult.lastInsertRowid))

    if (!skipActivityLog) {
      const logMessage = isTestData
        ? `Imported "${createdPost.title}" as Test Data (excluded from live metrics and outreach).`
        : `Imported "${createdPost.title}" (${createdPost.classification}${createdPost.isUsBased ? ', US' : ''}) via Gemini AI.`

      recordActivity(db, {
        category: 'Import',
        action: isTestData ? 'test_post_imported' : 'post_imported',
        message: logMessage,
        status: isTestData ? 'warning' : 'success',
        metadata: {
          postId: createdPost.id,
          classification: createdPost.classification,
          isTestData,
          emailDeliverable: outreach.emailDeliverable,
          recruiterExtracted: Boolean(extracted.recruiterEmail),
          recruiterCreated,
        },
      })
    }

    return {
      post: createdPost,
      recruiterCreated,
      isTestData,
      emailDeliverable: outreach.emailDeliverable,
    }
  })

  return insertTransaction()
}

export function deletePost(db, id) {
  const result = db.prepare('DELETE FROM job_posts WHERE id = ?').run(id)
  return result.changes > 0
}

/**
 * Revalidates existing imported non-sample posts against strict source evidence
 * without silently deleting any records.
 */
export function revalidateImportedPosts(db) {
  const rows = db
    .prepare(
      `SELECT id, title, description, author_name, agency, contract_type,
              classification, employment_type, location, is_us_based,
              recruiter_email, raw_text, keywords, required_skills, revalidation_note
       FROM job_posts
       WHERE is_sample = 0 AND is_test_data = 0`,
    )
    .all()

  const updateStmt = db.prepare(`
    UPDATE job_posts
    SET classification = ?,
        contract_type = ?,
        employment_type = ?,
        is_us_based = ?,
        recruiter_email = ?,
        email_deliverable = ?,
        keywords = ?,
        revalidation_note = ?
    WHERE id = ?
  `)

  const changes = []

  const tx = db.transaction(() => {
    for (const row of rows) {
      const sourceText = [
        row.raw_text,
        row.description,
        row.title,
        row.location,
        row.contract_type,
      ]
        .filter(Boolean)
        .join('\n')

      const currentClassification = row.classification || row.contract_type
      const { classification: nextClassification, employmentType: nextEmploymentType } =
        determineClassificationFromSource(
          sourceText,
          currentClassification,
          row.employment_type || row.contract_type,
        )

      const nextContractType =
        row.contract_type === 'C2C' && nextClassification !== 'C2C'
          ? nextClassification
          : row.contract_type || nextClassification

      const nextUsBased = hasUsLocationEvidence(row.location || '', sourceText)
        ? 1
        : 0

      let nextEmail = row.recruiter_email || null
      if (nextEmail && row.raw_text) {
        const appearsInRaw = row.raw_text
          .toLowerCase()
          .includes(nextEmail.toLowerCase())
        if (!appearsInRaw) nextEmail = null
      }
      const nextEmailDeliverable = assessEmailDeliverability(nextEmail).deliverable
        ? 1
        : 0

      const skills = parseJsonArrayColumn(row.required_skills)
      const nextKeywords = Array.from(
        new Set(
          [
            nextClassification,
            ...skills,
            ...parseJsonArrayColumn(row.keywords).filter(
              (kw) => kw !== 'C2C' || nextClassification === 'C2C',
            ),
          ].filter(Boolean),
        ),
      )

      const notes = []
      if (nextClassification !== currentClassification) {
        notes.push(
          `Reclassified ${currentClassification} -> ${nextClassification} (no explicit C2C/Corp-to-Corp evidence)`,
        )
      }
      if (nextUsBased !== row.is_us_based) {
        notes.push(
          `Updated US location flag (${Boolean(row.is_us_based)} -> ${Boolean(nextUsBased)})`,
        )
      }

      const nextNote =
        notes.length > 0 ? notes.join('; ') : row.revalidation_note || null

      const changed =
        nextClassification !== row.classification ||
        nextContractType !== row.contract_type ||
        nextUsBased !== row.is_us_based ||
        nextEmail !== (row.recruiter_email || null) ||
        nextNote !== (row.revalidation_note || null)

      if (changed) {
        updateStmt.run(
          nextClassification,
          nextContractType,
          nextEmploymentType,
          nextUsBased,
          nextEmail,
          nextEmailDeliverable,
          JSON.stringify(nextKeywords),
          nextNote,
          row.id,
        )
        changes.push({
          id: row.id,
          title: row.title,
          fromClassification: currentClassification,
          toClassification: nextClassification,
          note: nextNote,
        })
      }
    }

    if (changes.length > 0) {
      recordActivity(db, {
        category: 'Revalidation',
        action: 'posts_revalidated',
        message: `Revalidated ${changes.length} existing imported post(s) against source evidence without deleting records.`,
        status: 'info',
        metadata: { changes },
      })
    }
  })

  tx()
  return {
    checked: rows.length,
    updated: changes.length,
    changes,
  }
}
