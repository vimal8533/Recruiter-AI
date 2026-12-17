import { revalidateImportedPosts } from '../services/postService.js'
import {
  assessEmailDeliverability,
  classifyOutreachStatus,
  detectTestDataMarker,
} from '../services/testDataClassifier.js'

function ensureColumns(db, tableName, columns) {
  const existing = new Set(
    db.prepare(`PRAGMA table_info(${tableName})`).all().map((col) => col.name),
  )
  for (const [colName, colType] of columns) {
    if (!existing.has(colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colType};`)
    }
  }
}

/**
 * Reconciles existing rows (such as previously imported TEST DATA records)
 * non-destructively without removing genuine records.
 */
export function reconcileTestDataRecords(db) {
  const posts = db
    .prepare(
      'SELECT id, title, description, author_name, agency, raw_text, recruiter_email, is_sample, is_test_data, source FROM job_posts',
    )
    .all()

  const updatePostStmt = db.prepare(`
    UPDATE job_posts
    SET is_test_data = ?, email_deliverable = ?
    WHERE id = ?
  `)

  const testDataEmails = new Set()

  for (const post of posts) {
    const markedTestData =
      Boolean(post.is_test_data) ||
      detectTestDataMarker([
        post.raw_text,
        post.title,
        post.description,
        post.author_name,
        post.agency,
      ])

    const emailCheck = assessEmailDeliverability(post.recruiter_email)
    const isTestDataFlag = markedTestData ? 1 : 0
    const emailDeliverableFlag = emailCheck.deliverable ? 1 : 0

    if (markedTestData && post.recruiter_email) {
      testDataEmails.add(post.recruiter_email.trim().toLowerCase())
    }

    updatePostStmt.run(isTestDataFlag, emailDeliverableFlag, post.id)
  }

  const recruiters = db
    .prepare(
      'SELECT id, name, role, company, email, status, is_sample, is_test_data FROM recruiters',
    )
    .all()

  const updateRecruiterStmt = db.prepare(`
    UPDATE recruiters
    SET is_test_data = ?,
        email_deliverable = ?,
        outreach_blocked = ?,
        outreach_block_reason = ?,
        status = ?
    WHERE id = ?
  `)

  for (const rec of recruiters) {
    const normalizedEmail = (rec.email || '').trim().toLowerCase()
    const isSample = Boolean(rec.is_sample) || rec.status === 'Sample Lead'
    const isTestData =
      Boolean(rec.is_test_data) ||
      rec.status === 'Test Data' ||
      testDataEmails.has(normalizedEmail) ||
      detectTestDataMarker([rec.name, rec.role, rec.company])

    const outreach = classifyOutreachStatus({
      isSample,
      isTestData,
      email: rec.email,
    })

    let nextStatus = rec.status
    if (isTestData) {
      nextStatus = 'Test Data'
    } else if (!isSample && !outreach.emailDeliverable && rec.status === 'Extracted') {
      nextStatus = 'Non-Deliverable'
    }

    updateRecruiterStmt.run(
      isTestData ? 1 : 0,
      outreach.emailDeliverable ? 1 : 0,
      outreach.outreachBlocked ? 1 : 0,
      outreach.outreachBlockReason,
      nextStatus,
      rec.id,
    )
  }
}

/**
 * Creates core SQLite tables and applies non-destructive column migrations.
 */
export function applySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS job_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL,
      agency TEXT NOT NULL,
      contract_type TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      location TEXT NOT NULL,
      is_us_based INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      source_url TEXT,
      content_hash TEXT,
      recruiter_email TEXT,
      classification TEXT,
      employment_type TEXT,
      required_skills TEXT NOT NULL DEFAULT '[]',
      raw_text TEXT,
      ai_provider TEXT,
      revalidation_note TEXT,
      is_sample INTEGER NOT NULL DEFAULT 0,
      is_test_data INTEGER NOT NULL DEFAULT 0,
      email_deliverable INTEGER NOT NULL DEFAULT 0,
      posted_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recruiters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      company TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      location TEXT NOT NULL,
      is_us_based INTEGER NOT NULL DEFAULT 1,
      keywords TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'New',
      is_sample INTEGER NOT NULL DEFAULT 0,
      is_test_data INTEGER NOT NULL DEFAULT 0,
      email_deliverable INTEGER NOT NULL DEFAULT 0,
      outreach_blocked INTEGER NOT NULL DEFAULT 0,
      outreach_block_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_outreach_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recruiter_id INTEGER REFERENCES recruiters(id) ON DELETE SET NULL,
      subject TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'sent', 'draft', 'failed', 'replied', 'followed_up')),
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS gmail_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      gmail_user TEXT NOT NULL DEFAULT '',
      credential_hash TEXT NOT NULL DEFAULT '',
      is_verified INTEGER NOT NULL DEFAULT 0,
      last_tested_at TEXT,
      last_test_status TEXT NOT NULL DEFAULT 'untested',
      last_test_message TEXT NOT NULL DEFAULT '',
      default_cc TEXT NOT NULL DEFAULT '',
      default_bcc TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS google_gmail_connections (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      gmail_email TEXT NOT NULL,
      scopes TEXT NOT NULL DEFAULT '',
      access_token_enc TEXT NOT NULL DEFAULT '',
      refresh_token_enc TEXT NOT NULL DEFAULT '',
      token_expires_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      connected_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS linkedin_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      linkedin_sub TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      picture TEXT NOT NULL DEFAULT '',
      scopes TEXT NOT NULL DEFAULT '["openid","profile","email"]',
      access_token TEXT NOT NULL DEFAULT '',
      token_expires_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      connected_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      session_id TEXT PRIMARY KEY,
      connection_id INTEGER NOT NULL REFERENCES linkedin_connections(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'info',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      experience TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '[]',
      target_roles TEXT NOT NULL DEFAULT '[]',
      work_authorization TEXT NOT NULL DEFAULT '',
      relocation TEXT NOT NULL DEFAULT '',
      availability TEXT NOT NULL DEFAULT '',
      resume_original_name TEXT,
      resume_stored_name TEXT,
      resume_mime_type TEXT,
      resume_size INTEGER,
      resume_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS candidate_job_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      job_post_id INTEGER NOT NULL REFERENCES job_posts(id) ON DELETE CASCADE,
      match_score INTEGER NOT NULL,
      matched_skills TEXT NOT NULL DEFAULT '[]',
      missing_skills TEXT NOT NULL DEFAULT '[]',
      eligibility_status TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      ai_model TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(candidate_id, job_post_id)
    );

    CREATE TABLE IF NOT EXISTS customized_resumes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      job_post_id INTEGER REFERENCES job_posts(id) ON DELETE SET NULL,
      version_number INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      ai_model TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  ensureColumns(db, 'job_posts', [
    ['source_url', 'TEXT'],
    ['content_hash', 'TEXT'],
    ['recruiter_email', 'TEXT'],
    ['classification', 'TEXT'],
    ['employment_type', 'TEXT'],
    ['required_skills', "TEXT NOT NULL DEFAULT '[]'"],
    ['raw_text', 'TEXT'],
    ['ai_provider', 'TEXT'],
    ['revalidation_note', 'TEXT'],
    ['is_test_data', 'INTEGER NOT NULL DEFAULT 0'],
    ['email_deliverable', 'INTEGER NOT NULL DEFAULT 0'],
  ])

  ensureColumns(db, 'recruiters', [
    ['is_test_data', 'INTEGER NOT NULL DEFAULT 0'],
    ['email_deliverable', 'INTEGER NOT NULL DEFAULT 0'],
    ['outreach_blocked', 'INTEGER NOT NULL DEFAULT 0'],
    ['outreach_block_reason', 'TEXT'],
  ])

  ensureColumns(db, 'email_outreach_logs', [
    ['job_post_id', 'INTEGER REFERENCES job_posts(id) ON DELETE SET NULL'],
    ['candidate_id', 'INTEGER REFERENCES candidates(id) ON DELETE SET NULL'],
    [
      'customized_resume_id',
      'INTEGER REFERENCES customized_resumes(id) ON DELETE SET NULL',
    ],
    [
      'parent_log_id',
      'INTEGER REFERENCES email_outreach_logs(id) ON DELETE SET NULL',
    ],
    ['attachment_type', "TEXT NOT NULL DEFAULT 'none'"],
    ['attachment_name', 'TEXT'],
    ['candidate_note', "TEXT NOT NULL DEFAULT ''"],
    ['recipient_name', "TEXT NOT NULL DEFAULT ''"],
    ['recipient_email', "TEXT NOT NULL DEFAULT ''"],
    ['cc_emails', "TEXT NOT NULL DEFAULT ''"],
    ['bcc_emails', "TEXT NOT NULL DEFAULT ''"],
    ['body', "TEXT NOT NULL DEFAULT ''"],
    ['review_status', "TEXT NOT NULL DEFAULT 'pending_review'"],
    ['ai_generated', 'INTEGER NOT NULL DEFAULT 0'],
    ['ai_model', 'TEXT'],
    ['message_id', 'TEXT'],
    ['in_reply_to', 'TEXT'],
    ['references_header', 'TEXT'],
    ['sent_at', 'TEXT'],
    ['replied_at', 'TEXT'],
    ['reply_message_id', 'TEXT'],
    ['reply_from', 'TEXT'],
    ['reply_snippet', 'TEXT'],
    ['follow_up_sent_at', 'TEXT'],
    ['delivery_error', 'TEXT'],
    ['updated_at', 'TEXT'],
  ])

  const emailTableMeta = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'email_outreach_logs'",
    )
    .get()
  if (emailTableMeta?.sql && !emailTableMeta.sql.includes("'followed_up'")) {
    db.pragma('foreign_keys = OFF')
    const rebuildTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE email_outreach_logs_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          recruiter_id INTEGER REFERENCES recruiters(id) ON DELETE SET NULL,
          job_post_id INTEGER REFERENCES job_posts(id) ON DELETE SET NULL,
          candidate_id INTEGER REFERENCES candidates(id) ON DELETE SET NULL,
          customized_resume_id INTEGER REFERENCES customized_resumes(id) ON DELETE SET NULL,
          parent_log_id INTEGER REFERENCES email_outreach_logs(id) ON DELETE SET NULL,
          attachment_type TEXT NOT NULL DEFAULT 'none',
          attachment_name TEXT,
          candidate_note TEXT NOT NULL DEFAULT '',
          recipient_name TEXT NOT NULL DEFAULT '',
          recipient_email TEXT NOT NULL DEFAULT '',
          cc_emails TEXT NOT NULL DEFAULT '',
          bcc_emails TEXT NOT NULL DEFAULT '',
          subject TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL CHECK(status IN ('pending', 'sent', 'draft', 'failed', 'replied', 'followed_up')),
          review_status TEXT NOT NULL DEFAULT 'pending_review',
          ai_generated INTEGER NOT NULL DEFAULT 0,
          ai_model TEXT,
          message_id TEXT,
          in_reply_to TEXT,
          references_header TEXT,
          sent_at TEXT,
          replied_at TEXT,
          reply_message_id TEXT,
          reply_from TEXT,
          reply_snippet TEXT,
          follow_up_sent_at TEXT,
          delivery_error TEXT,
          is_sample INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT
        );

        INSERT INTO email_outreach_logs_new (
          id, recruiter_id, job_post_id, candidate_id, customized_resume_id,
          parent_log_id, attachment_type, attachment_name, candidate_note,
          recipient_name, recipient_email, cc_emails, bcc_emails,
          subject, body, status, review_status, ai_generated, ai_model,
          message_id, in_reply_to, references_header, sent_at, replied_at,
          reply_message_id, reply_from, reply_snippet, follow_up_sent_at,
          delivery_error, is_sample, created_at, updated_at
        )
        SELECT
          id, recruiter_id, job_post_id, candidate_id, customized_resume_id,
          parent_log_id, COALESCE(attachment_type, 'none'), attachment_name, COALESCE(candidate_note, ''),
          COALESCE(recipient_name, ''), COALESCE(recipient_email, ''), COALESCE(cc_emails, ''), COALESCE(bcc_emails, ''),
          subject, COALESCE(body, ''), status, COALESCE(review_status, 'pending_review'),
          COALESCE(ai_generated, 0), ai_model, message_id, in_reply_to, references_header,
          sent_at, replied_at, reply_message_id, reply_from, reply_snippet,
          follow_up_sent_at, delivery_error, COALESCE(is_sample, 0), created_at, updated_at
        FROM email_outreach_logs;

        DROP TABLE email_outreach_logs;
        ALTER TABLE email_outreach_logs_new RENAME TO email_outreach_logs;
      `)
    })
    rebuildTx()
    db.pragma('foreign_keys = ON')
  }

  ensureColumns(db, 'candidates', [
    ['resume_text', "TEXT NOT NULL DEFAULT ''"],
  ])

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_job_posts_content_hash
      ON job_posts(content_hash)
      WHERE content_hash IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_job_posts_source_url
      ON job_posts(source_url)
      WHERE source_url IS NOT NULL AND source_url != '';

    CREATE INDEX IF NOT EXISTS idx_outreach_status
      ON email_outreach_logs(status, is_sample);

    CREATE INDEX IF NOT EXISTS idx_outreach_message_id
      ON email_outreach_logs(message_id)
      WHERE message_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_outreach_parent_log_id
      ON email_outreach_logs(parent_log_id)
      WHERE parent_log_id IS NOT NULL;
  `)

  reconcileTestDataRecords(db)
  revalidateImportedPosts(db)
}
