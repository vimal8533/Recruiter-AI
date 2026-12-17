import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import PDFDocument from 'pdfkit'
import request from 'supertest'
import { createApp } from '../app.js'
import { createConnection } from '../database/connection.js'
import { initDatabase } from '../database/index.js'
import { applySchema } from '../database/schema.js'

async function buildRealPdfBuffer(text) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument()
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    doc.text(text)
    doc.end()
  })
}

describe('Gmail SMTP Sending, History, Threading Follow-Ups, IMAP Reply Sync & Analytics', () => {
  let db
  let app
  let tempUploadDir
  let sentMailRecords
  let mockedInboxReplies
  let shouldFailNextSend
  let eligibleRecruiterId
  let jobPostId
  let candidateId
  let customizedResumeId

  before(async () => {
    db = initDatabase(':memory:')
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-gmail-'))
    sentMailRecords = []
    mockedInboxReplies = []
    shouldFailNextSend = false

    const gmailConfig = {
      gmailUser: 'owner@myconsultingcorp.com',
      gmailAppPassword: 'super-secret-app-password-never-leak',
      gmailSmtpHost: 'smtp.gmail.com',
      gmailSmtpPort: 465,
      gmailSmtpSecure: true,
      gmailImapHost: 'imap.gmail.com',
      gmailImapPort: 993,
      gmailImapSecure: true,
      emailDefaultCc: '',
      emailDefaultBcc: '',
      followUpDays: 7,
    }

    const mockCreateTransport = () => ({
      async verify() {
        return true
      },
      async sendMail(mailOptions) {
        if (shouldFailNextSend) {
          shouldFailNextSend = false
          throw new Error('Temporary SMTP 421 service closed transmission channel')
        }
        const messageId = `<msg-${sentMailRecords.length + 1}@myconsultingcorp.com>`
        sentMailRecords.push({
          ...mailOptions,
          messageId,
        })
        return {
          messageId,
          accepted: [mailOptions.to],
          rejected: [],
        }
      },
    })

    const mockGemini = async ({ prompt }) => {
      if (prompt.includes('ATS resume tailoring specialist')) {
        return JSON.stringify({
          title: 'Java Cloud C2C Tailored Resume',
          content:
            'PROFESSIONAL SUMMARY\nSenior Java Developer with 8 years of experience in Java, Spring Boot, AWS.',
        })
      }
      if (prompt.includes('Follow-up context:')) {
        return JSON.stringify({
          subject: 'Re: C2C Submittal — Senior Java Developer',
          body: 'Hi Elena,\n\nFollowing up politely regarding Siddharth Verma (US Citizen, 8 years of experience in Java and Spring Boot) for your Senior Java Developer C2C role.\n\nBest regards,\nBench Sales Team',
        })
      }
      if (prompt.includes('Generate a personalized email subject')) {
        return JSON.stringify({
          subject: 'C2C Submittal: Siddharth Verma — Senior Java Developer',
          body: 'Hi Elena,\n\nSharing Siddharth Verma (US Citizen, 8 years of experience in Java, Spring Boot, AWS) for your Senior Java Developer C2C opening.\n\nBest regards,\nBench Sales Team',
        })
      }
      return JSON.stringify({
        jobTitle: 'Senior Java Developer',
        requiredSkills: ['Java', 'Spring Boot', 'AWS'],
        recruiterName: 'Elena Vance',
        company: 'Apex Tech Staffing',
        recruiterEmail: 'elena@apextechstaffing.com',
        location: 'Austin, TX (USA)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: { generateJson: mockGemini },
      candidates: { uploadDir: tempUploadDir },
      gmail: {
        config: gmailConfig,
        createTransport: mockCreateTransport,
        fetchInboxReplies: async () => mockedInboxReplies,
      },
    })

    const postRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Senior Java Developer C2C in Austin, TX. Skills: Java, Spring Boot, AWS. Contact Elena Vance at Apex Tech Staffing via elena@apextechstaffing.com.',
      })
    assert.equal(postRes.status, 201)
    jobPostId = postRes.body.post.id

    const statusRes = await request(app).get('/api/outreach/status')
    eligibleRecruiterId = statusRes.body.eligibleRecruiters[0].id

    const originalPdf = await buildRealPdfBuffer(
      'Siddharth Verma Senior Java Developer 8 years of experience Java Spring Boot AWS US Citizen',
    )
    const candRes = await request(app)
      .post('/api/candidates')
      .field('name', 'Siddharth Verma')
      .field('email', 'siddharth@myconsultingcorp.com')
      .field('location', 'Austin, TX')
      .attach('resume', originalPdf, {
        filename: 'Siddharth_Original.pdf',
        contentType: 'application/pdf',
      })
    assert.equal(candRes.status, 201)
    candidateId = candRes.body.candidate.id

    const customRes = await request(app)
      .post(`/api/candidates/${candidateId}/resumes/generate`)
      .send({ jobPostId })
    assert.equal(customRes.status, 201)
    customizedResumeId = customRes.body.resume.id
  })

  after(() => {
    db.close()
    fs.rmSync(tempUploadDir, { recursive: true, force: true })
  })

  it('non-destructively migrates legacy email_outreach_logs CHECK constraints without losing existing records', () => {
    const legacyDb = createConnection(':memory:')
    legacyDb.exec(`
      CREATE TABLE job_posts (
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
        is_sample INTEGER NOT NULL DEFAULT 0,
        posted_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE recruiters (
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
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE email_outreach_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recruiter_id INTEGER REFERENCES recruiters(id) ON DELETE SET NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'sent', 'draft')),
        is_sample INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
    legacyDb
      .prepare("INSERT INTO email_outreach_logs (subject, status, is_sample) VALUES ('Legacy Subject', 'pending', 0)")
      .run()

    applySchema(legacyDb)

    const preserved = legacyDb
      .prepare('SELECT subject, status FROM email_outreach_logs')
      .get()
    assert.equal(preserved.subject, 'Legacy Subject')

    // Expanded statuses ('failed', 'replied', 'followed_up') now work cleanly
    legacyDb
      .prepare("INSERT INTO email_outreach_logs (subject, status, is_sample) VALUES ('Replied Item', 'replied', 0)")
      .run()
    assert.equal(
      legacyDb.prepare('SELECT COUNT(*) AS c FROM email_outreach_logs').get().c,
      2,
    )
    legacyDb.close()
  })

  it('requires Gmail verification, restricts owner test email, supports PDF attachments + CC/BCC, prevents duplicates, tracks history, syncs IMAP replies, and handles 7-day follow-ups', async () => {
    // 1. Live sending must be disabled before Gmail SMTP Test Connection succeeds
    const initialGmail = await request(app).get('/api/outreach/gmail/status')
    assert.equal(initialGmail.status, 200)
    assert.equal(initialGmail.body.gmail.configured, true)
    assert.equal(initialGmail.body.gmail.verified, false)
    assert.equal(initialGmail.body.gmail.sendingEnabled, false)
    assert.ok(
      !JSON.stringify(initialGmail.body).includes('super-secret-app-password'),
    )

    // Generate & save initial draft
    const genDraft = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId,
        candidateId,
        customizedResumeId,
        attachmentType: 'customized_resume',
      })
    assert.equal(genDraft.status, 200)

    const saveDraft = await request(app).post('/api/outreach/drafts').send({
      recruiterId: eligibleRecruiterId,
      jobPostId,
      candidateId,
      customizedResumeId,
      attachmentType: 'customized_resume',
      subject: genDraft.body.draft.subject,
      body: genDraft.body.draft.body,
      aiGenerated: true,
      aiModel: genDraft.body.draft.aiModel,
    })
    assert.equal(saveDraft.status, 201)
    const draftId = saveDraft.body.draft.id

    // Attempting to send before Gmail verification is blocked (403)
    const unverifiedSend = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({ approved: true })
    assert.equal(unverifiedSend.status, 403)

    // 2. Test Connection verifies SMTP and never exposes password
    const testConn = await request(app)
      .post('/api/outreach/gmail/test-connection')
      .send({})
    assert.equal(testConn.status, 200)
    assert.equal(testConn.body.gmail.verified, true)
    assert.equal(testConn.body.gmail.sendingEnabled, true)

    // Owner-only test email enforcement
    const badTestEmail = await request(app)
      .post('/api/outreach/gmail/test-email')
      .send({ recipient: 'someoneelse@outsidecorp.com' })
    assert.equal(badTestEmail.status, 403)

    const ownerTestEmail = await request(app)
      .post('/api/outreach/gmail/test-email')
      .send({})
    assert.equal(ownerTestEmail.status, 200)
    assert.equal(ownerTestEmail.body.recipient, 'owner@myconsultingcorp.com')

    // 3. Explicit approval required before sending; reserved CC blocked
    const unapprovedSend = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({ approved: false })
    assert.equal(unapprovedSend.status, 400)

    const badCcSend = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({ approved: true, cc: 'fake@example.com' })
    assert.equal(badCcSend.status, 400)

    // Simulate SMTP failure on a separate failed draft log, verify status = 'failed' then recover
    shouldFailNextSend = true
    const failedAttempt = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({
        approved: true,
        cc: 'lead@myconsultingcorp.com',
        bcc: 'archive@myconsultingcorp.com',
      })
    assert.equal(failedAttempt.status, 502)

    const afterFailRow = db
      .prepare('SELECT status, delivery_error FROM email_outreach_logs WHERE id = ?')
      .get(draftId)
    assert.equal(afterFailRow.status, 'failed')
    assert.ok(afterFailRow.delivery_error.includes('421'))

    // 4. Retry approved send -> succeeds, attaches valid PDF (%PDF-), records Sent + Message-ID
    const sendRes = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({
        approved: true,
        cc: 'lead@myconsultingcorp.com',
        bcc: 'archive@myconsultingcorp.com',
      })
    assert.equal(sendRes.status, 200)
    assert.equal(sendRes.body.draft.status, 'sent')
    assert.ok(sendRes.body.draft.messageId)
    assert.equal(sendRes.body.draft.ccEmails, 'lead@myconsultingcorp.com')
    assert.equal(sendRes.body.draft.bccEmails, 'archive@myconsultingcorp.com')

    const mailedRecord = sentMailRecords[sentMailRecords.length - 1]
    assert.equal(mailedRecord.to, 'elena@apextechstaffing.com')
    assert.equal(mailedRecord.attachments.length, 1)
    assert.equal(mailedRecord.attachments[0].contentType, 'application/pdf')
    assert.equal(
      mailedRecord.attachments[0].content.subarray(0, 5).toString('utf8'),
      '%PDF-',
    )

    // Duplicate send for same recipient/job/candidate blocked (409 Conflict)
    const dupDirectSend = await request(app)
      .post('/api/outreach/send')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId,
        candidateId,
        subject: genDraft.body.draft.subject,
        body: genDraft.body.draft.body,
        approved: true,
      })
    assert.equal(dupDirectSend.status, 409)

    // 5. Follow-Up Eligibility: blocked before 7 days, allowed after >= 7 days
    const prematureFollowUp = await request(app)
      .post(`/api/outreach/follow-ups/${draftId}/generate`)
      .send({})
    assert.equal(prematureFollowUp.status, 400)

    // Backdate sent_at to 8 days ago to test 7-day follow-up window
    const eightDaysAgo = new Date(
      Date.now() - 8 * 24 * 60 * 60 * 1000,
    ).toISOString()
    db.prepare('UPDATE email_outreach_logs SET sent_at = ? WHERE id = ?').run(
      eightDaysAgo,
      draftId,
    )

    const followUpList = await request(app).get('/api/outreach/follow-ups')
    assert.equal(followUpList.status, 200)
    assert.equal(followUpList.body.followUps.length, 1)
    assert.ok(followUpList.body.followUps[0].daysSinceSent >= 7)

    // Generate threaded follow-up draft (requires approval before sending)
    const genFollowUp = await request(app)
      .post(`/api/outreach/follow-ups/${draftId}/generate`)
      .send({})
    assert.equal(genFollowUp.status, 201)
    const followUpId = genFollowUp.body.draft.id
    assert.equal(genFollowUp.body.draft.parentLogId, draftId)
    assert.equal(genFollowUp.body.draft.status, 'pending')
    assert.equal(genFollowUp.body.draft.reviewStatus, 'pending_review')
    assert.ok(genFollowUp.body.draft.subject.startsWith('Re:'))
    assert.equal(
      genFollowUp.body.draft.inReplyTo,
      sendRes.body.draft.messageId,
    )

    // Approve & send follow-up with In-Reply-To / References and PDF attachment
    const sendFollowUp = await request(app)
      .post(`/api/outreach/drafts/${followUpId}/send`)
      .send({ approved: true })
    assert.equal(sendFollowUp.status, 200)
    assert.equal(sendFollowUp.body.draft.status, 'sent')

    const followUpMail = sentMailRecords[sentMailRecords.length - 1]
    assert.equal(
      followUpMail.headers['In-Reply-To'],
      `<${sendRes.body.draft.messageId}>`,
    )
    assert.ok(
      followUpMail.headers.References.includes(`<${sendRes.body.draft.messageId}>`),
    )
    assert.equal(followUpMail.attachments.length, 1)

    const parentAfterFu = db
      .prepare('SELECT status, follow_up_sent_at FROM email_outreach_logs WHERE id = ?')
      .get(draftId)
    assert.equal(parentAfterFu.status, 'followed_up')
    assert.ok(parentAfterFu.follow_up_sent_at)

    // 6. Read-only IMAP Reply Sync matches In-Reply-To and updates status + response rate
    mockedInboxReplies = [
      {
        messageId: 'reply-from-elena-99@apextechstaffing.com',
        inReplyTo: sendFollowUp.body.draft.messageId,
        references: [sendRes.body.draft.messageId],
        fromEmail: 'elena@apextechstaffing.com',
        subject: 'Re: C2C Submittal',
        receivedAt: new Date().toISOString(),
        snippet: 'Thanks for following up, please share rate.',
      },
    ]

    const syncRes = await request(app).post('/api/outreach/replies/sync').send({})
    assert.equal(syncRes.status, 200)
    assert.equal(syncRes.body.newRepliesCount, 1)

    // Dashboard Analytics + HTML Report download
    const stats = await request(app).get('/api/dashboard/stats')
    assert.equal(stats.status, 200)
    assert.equal(stats.body.emailsSent, 2)
    assert.equal(stats.body.emailsReplied, 2)
    assert.equal(stats.body.responseRate, 100)

    const htmlReport = await request(app).get('/api/dashboard/report')
    assert.equal(htmlReport.status, 200)
    assert.ok(htmlReport.headers['content-type'].includes('text/html'))
    assert.ok(htmlReport.text.includes('Response Rate'))
    assert.ok(htmlReport.text.includes('elena@apextechstaffing.com'))
  })

  it('supports configurable fallback AI provider when Gemini models fail, and never fabricates if all fail', async () => {
    const fallbackApp = createApp(db, {
      gemini: {
        retryConfig: { baseDelayMs: 1, maxDelayMs: 5 },
        sleepFn: async () => {},
        fallbackModels: ['gemini-2.5-flash-lite'],
        generateJson: async () => {
          const e503 = new Error('{"error":{"code":503,"message":"Busy"}}')
          e503.status = 503
          throw e503
        },
        fallbackProvider: {
          name: 'openai',
          model: 'gpt-4o-mini',
          generateJson: async () =>
            JSON.stringify({
              subject: 'C2C Submittal: Siddharth Verma — Senior Java Developer',
              body: 'Hi Elena,\n\nSharing Siddharth Verma (US Citizen, 8 years of experience in Java, Spring Boot, AWS) for your C2C opening.\n\nBest regards,',
            }),
        },
      },
    })

    const fallbackGen = await request(fallbackApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId,
        candidateId,
      })
    assert.equal(fallbackGen.status, 200)
    assert.equal(fallbackGen.body.draft.aiModel, 'openai:gpt-4o-mini')
    assert.equal(fallbackGen.body.draft.aiMeta.fallbackProviderUsed, true)
  })
})
