import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import PDFDocument from 'pdfkit'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'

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

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    },
  }
}

describe('Gmail API OAuth 2.0 (HTTPS Delivery, Encrypted Tokens, Refresh & Reply Sync)', () => {
  let dbPath
  let db
  let app
  let tempDir
  let ownerEmail
  let clientId
  let clientSecret
  let redirectUri
  let fetchCalls
  let sentGmailPayloads
  let mockProfileEmail
  let mockInboxReplyList
  let recruiterId
  let jobPostId
  let candidateId
  let customizedResumeId

  function createMockFetch() {
    return async (url, init = {}) => {
      const urlStr = String(url)
      fetchCalls.push({ url: urlStr, method: init.method || 'GET', body: init.body })

      if (urlStr === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(String(init.body || ''))
        const grantType = params.get('grant_type')
        if (grantType === 'authorization_code') {
          return makeJsonResponse({
            access_token: 'mock-access-token-initial-secret',
            refresh_token: 'mock-refresh-token-persistent-secret',
            expires_in: 3600,
            scope:
              'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
            token_type: 'Bearer',
          })
        }
        if (grantType === 'refresh_token') {
          assert.equal(
            params.get('refresh_token'),
            'mock-refresh-token-persistent-secret',
          )
          return makeJsonResponse({
            access_token: 'mock-access-token-refreshed-secret',
            expires_in: 3600,
            token_type: 'Bearer',
          })
        }
      }

      if (urlStr === 'https://oauth2.googleapis.com/revoke') {
        return makeJsonResponse({}, 200)
      }

      if (
        urlStr === 'https://gmail.googleapis.com/gmail/v1/users/me/profile'
      ) {
        return makeJsonResponse({
          emailAddress: mockProfileEmail,
          messagesTotal: 120,
        })
      }

      if (
        urlStr === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
      ) {
        const payload = JSON.parse(String(init.body || '{}'))
        const decodedMime = Buffer.from(payload.raw || '', 'base64url').toString(
          'utf8',
        )
        const msgIdMatch = decodedMime.match(/^Message-ID:\s*(.+)$/im)
        const assignedMessageId = msgIdMatch
          ? msgIdMatch[1].trim()
          : `<gmail-sent-${sentGmailPayloads.length + 1}@mail.gmail.com>`

        sentGmailPayloads.push({
          raw: payload.raw,
          decodedMime,
          messageId: assignedMessageId,
          authHeader: init.headers?.Authorization,
        })

        return makeJsonResponse({
          id: `gmail-msg-${sentGmailPayloads.length}`,
          threadId: `gmail-thread-${sentGmailPayloads.length}`,
          labelIds: ['SENT'],
        })
      }

      if (
        urlStr.startsWith(
          'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=',
        )
      ) {
        return makeJsonResponse({
          messages: mockInboxReplyList.map((m) => ({ id: m.id })),
        })
      }

      if (
        urlStr.startsWith(
          'https://gmail.googleapis.com/gmail/v1/users/me/messages/',
        )
      ) {
        const idMatch = urlStr.match(/\/messages\/([^?]+)/)
        const targetId = idMatch ? decodeURIComponent(idMatch[1]) : ''

        if (targetId.startsWith('gmail-msg-')) {
          const idx = Number(targetId.replace('gmail-msg-', '')) - 1
          const sent = sentGmailPayloads[idx]
          return makeJsonResponse({
            id: targetId,
            payload: {
              headers: [{ name: 'Message-ID', value: sent?.messageId || '' }],
            },
          })
        }

        const reply = mockInboxReplyList.find((m) => m.id === targetId)
        if (reply) {
          return makeJsonResponse(reply)
        }
      }

      return makeJsonResponse({ error: { message: 'Unexpected mock URL' } }, 404)
    }
  }

  function buildConfiguredApp(targetDb) {
    const gmailConfig = {
      nodeEnv: 'production',
      googleClientId: clientId,
      googleClientSecret: clientSecret,
      googleRedirectUri: redirectUri,
      gmailUser: ownerEmail,
      tokenEncryptionKey: 'test-token-encryption-key-32-chars',
      emailDefaultCc: '',
      emailDefaultBcc: '',
      followUpDays: 7,
    }

    return createApp(targetDb, {
      sessionSecret: 'test-session-secret-for-google-oauth',
      frontendUrl: 'https://recruiter-ai.example.up.railway.app',
      candidates: { uploadDir: tempDir },
      gmail: {
        config: gmailConfig,
        fetchImpl: createMockFetch(),
        sessionSecret: 'test-session-secret-for-google-oauth',
        frontendUrl: 'https://recruiter-ai.example.up.railway.app',
      },
      gemini: {
        generateFn: async () =>
          JSON.stringify({
            subject: 'C2C Submission: Senior Java Developer',
            body: 'Hi Hiring Team,\n\nSharing Priya Nair for your Senior Java Developer C2C role.\n\nBest regards,\nPriya Nair',
          }),
        modelName: 'gemini-3.5-flash-lite',
      },
    })
  }

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-google-oauth-'))
    dbPath = path.join(tempDir, 'persistent-recruiter.db')
    db = initDatabase(dbPath)

    ownerEmail = 'owner.benchsales@gmail.com'
    clientId = '123456789-test.apps.googleusercontent.com'
    clientSecret = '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ose'
    redirectUri = 'http://localhost:5000/api/auth/google/callback'
    fetchCalls = []
    sentGmailPayloads = []
    mockProfileEmail = ownerEmail
    mockInboxReplyList = []

    const postRes = db
      .prepare(`
        INSERT INTO job_posts (
          title, description, author_name, agency, contract_type,
          keywords, location, is_us_based, source, recruiter_email,
          classification, employment_type, required_skills, is_sample,
          is_test_data, email_deliverable, posted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        'Senior Java Developer (C2C)',
        'Looking for Senior Java Developer on C2C only in Dallas, TX.',
        'Rohan Verma',
        'BluePeak Systems',
        'C2C',
        JSON.stringify(['Java Developer', 'C2C']),
        'Dallas, TX',
        1,
        'manual_import',
        'rohan.verma@bluepeaksys.com',
        'C2C',
        'C2C',
        JSON.stringify(['Java', 'Spring Boot', 'Microservices']),
        0,
        0,
        1,
        new Date().toISOString(),
      )
    jobPostId = Number(postRes.lastInsertRowid)

    const recRes = db
      .prepare(`
        INSERT INTO recruiters (
          name, role, company, email, location, is_us_based,
          keywords, status, is_sample, is_test_data, email_deliverable,
          outreach_blocked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        'Rohan Verma',
        'Technical Recruiter',
        'BluePeak Systems',
        'rohan.verma@bluepeaksys.com',
        'Dallas, TX',
        1,
        JSON.stringify(['Java Developer', 'C2C']),
        'Extracted',
        0,
        0,
        1,
        0,
      )
    recruiterId = Number(recRes.lastInsertRowid)

    const pdfPath = path.join(tempDir, 'priya-resume.pdf')
    fs.writeFileSync(
      pdfPath,
      await buildRealPdfBuffer('Priya Nair Senior Java Developer 8 years C2C'),
    )

    const candRes = db
      .prepare(`
        INSERT INTO candidates (
          name, email, phone, location, experience, skills,
          target_roles, work_authorization, resume_original_name,
          resume_stored_name, resume_mime_type, resume_size, resume_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        'Priya Nair',
        'priya.nair@consultcorp.com',
        '555-0101',
        'Austin, TX',
        '8 years',
        JSON.stringify(['Java', 'Spring Boot', 'Microservices', 'AWS']),
        JSON.stringify(['Java Developer']),
        'H1B C2C Eligible',
        'Priya_Nair_Java.pdf',
        'priya-resume.pdf',
        'application/pdf',
        1024,
        'Priya Nair Senior Java Developer 8 years C2C',
      )
    candidateId = Number(candRes.lastInsertRowid)

    const customRes = db
      .prepare(`
        INSERT INTO customized_resumes (
          candidate_id, job_post_id, version_number, title, content, ai_model
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        candidateId,
        jobPostId,
        1,
        'Priya Nair - Java Developer C2C Resume',
        'PRIYA NAIR\nSenior Java Developer\nSkills: Java, Spring Boot, Microservices',
        'gemini-3.5-flash-lite',
      )
    customizedResumeId = Number(customRes.lastInsertRowid)

    app = buildConfiguredApp(db)
  })

  after(() => {
    db?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('requires Gmail OAuth in production before sending or syncing replies', async () => {
    const statusRes = await request(app).get('/api/auth/google/status')
    assert.equal(statusRes.status, 200)
    assert.equal(statusRes.body.gmail.configured, true)
    assert.equal(statusRes.body.gmail.connected, false)
    assert.equal(statusRes.body.gmail.ownerEmail, ownerEmail)

    const outreachStatusRes = await request(app).get('/api/outreach/gmail/status')
    assert.equal(outreachStatusRes.status, 200)
    assert.equal(outreachStatusRes.body.gmail.authMode, 'gmail_api_oauth')
    assert.equal(outreachStatusRes.body.gmail.sendingEnabled, false)

    const syncFail = await request(app).post('/api/outreach/replies/sync').send({})
    assert.equal(syncFail.status, 503)
  })

  it('initiates Google OAuth with strict gmail.send & gmail.readonly scopes and validates CSRF state', async () => {
    const connectRes = await request(app)
      .get('/api/auth/google/connect?mode=json')
      .set('Accept', 'application/json')

    assert.equal(connectRes.status, 200)
    assert.ok(connectRes.body.authUrl.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'))

    const parsed = new URL(connectRes.body.authUrl)
    assert.equal(parsed.searchParams.get('client_id'), clientId)
    assert.equal(parsed.searchParams.get('redirect_uri'), redirectUri)
    assert.equal(parsed.searchParams.get('access_type'), 'offline')
    assert.equal(
      parsed.searchParams.get('scope'),
      'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
    )

    const setCookies = connectRes.headers['set-cookie'] || []
    assert.ok(setCookies.some((c) => c.startsWith('recruiter_ai_google_oauth_state=')))

    const mismatchRes = await request(app)
      .get('/api/auth/google/callback?code=abc&state=goog_wrong_state')
      .set('Accept', 'application/json')
      .set('Cookie', setCookies)
    assert.equal(mismatchRes.status, 400)
  })

  it('blocks Gmail OAuth connection when signed-in account does not match GMAIL_USER', async () => {
    const agent = request.agent(app)
    const connectRes = await agent
      .get('/api/auth/google/connect?mode=json')
      .set('Accept', 'application/json')

    const parsed = new URL(connectRes.body.authUrl)
    const state = parsed.searchParams.get('state')

    mockProfileEmail = 'intruder@gmail.com'
    const cbRes = await agent
      .get(`/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`)
      .set('Accept', 'application/json')

    mockProfileEmail = ownerEmail
    assert.equal(cbRes.status, 403)
    assert.match(cbRes.body.error.message, /restricted to the configured owner/i)

    const row = db.prepare('SELECT * FROM google_gmail_connections WHERE id = 1').get()
    assert.equal(row, undefined)
  })

  it('connects Gmail OAuth, stores encrypted tokens persistently in SQLite, and hides secrets from API responses', async () => {
    const agent = request.agent(app)
    const connectRes = await agent
      .get('/api/auth/google/connect?mode=json')
      .set('Accept', 'application/json')

    const state = new URL(connectRes.body.authUrl).searchParams.get('state')
    const cbRes = await agent
      .get(`/api/auth/google/callback?code=good-auth-code&state=${encodeURIComponent(state)}`)
      .set('Accept', 'application/json')

    assert.equal(cbRes.status, 200)
    assert.equal(cbRes.body.connected, true)
    assert.equal(cbRes.body.gmail.connected, true)
    assert.equal(cbRes.body.gmail.ownerEmail, ownerEmail)
    assert.deepEqual(cbRes.body.gmail.scopes, [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.readonly',
    ])

    const rawRow = db
      .prepare('SELECT * FROM google_gmail_connections WHERE id = 1')
      .get()
    assert.ok(rawRow)
    assert.equal(rawRow.gmail_email, ownerEmail)
    assert.notEqual(rawRow.access_token_enc, 'mock-access-token-initial-secret')
    assert.notEqual(rawRow.refresh_token_enc, 'mock-refresh-token-persistent-secret')
    assert.equal(rawRow.access_token_enc.split('.').length, 3)

    const statusJson = JSON.stringify(cbRes.body)
    assert.ok(!statusJson.includes('mock-access-token'))
    assert.ok(!statusJson.includes('mock-refresh-token'))
    assert.ok(!statusJson.includes(clientSecret))

    // Simulate Railway container restart reusing persistent SQLite file
    db.close()
    db = initDatabase(dbPath)
    app = buildConfiguredApp(db)

    const reloadedStatus = await request(app).get('/api/auth/google/status')
    assert.equal(reloadedStatus.status, 200)
    assert.equal(reloadedStatus.body.gmail.connected, true)
    assert.equal(reloadedStatus.body.gmail.ownerEmail, ownerEmail)
  })

  it('refreshes expired OAuth tokens automatically and sends owner test email over HTTPS', async () => {
    db.prepare(
      "UPDATE google_gmail_connections SET token_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = 1",
    ).run()

    const testEmailRes = await request(app)
      .post('/api/outreach/gmail/test-email')
      .send({})

    assert.equal(testEmailRes.status, 200)
    assert.equal(testEmailRes.body.sent, true)
    assert.equal(testEmailRes.body.recipient, ownerEmail)
    assert.equal(testEmailRes.body.transport, 'gmail_api_oauth')

    const lastSent = sentGmailPayloads.at(-1)
    assert.equal(lastSent.authHeader, 'Bearer mock-access-token-refreshed-secret')
    assert.match(lastSent.decodedMime, /Gmail_API_OAuth|Gmail API OAuth 2\.0 integration/i)
  })

  it('requires manual approval and dispatches recruiter email with CC, BCC, and resume PDF via Gmail REST API', async () => {
    const draftRes = await request(app).post('/api/outreach/drafts').send({
      recruiterId,
      jobPostId,
      candidateId,
      customizedResumeId,
      attachmentType: 'customized_resume',
      subject: 'C2C Submission: Priya Nair - Senior Java Developer',
      body: 'Hi Rohan,\n\nPlease find attached Priya Nair resume for the Senior Java Developer C2C position.\n\nBest regards,\nBench Sales',
    })
    assert.equal(draftRes.status, 201)
    const draftId = draftRes.body.draft.id

    const unapprovedRes = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({ approved: false })
    assert.equal(unapprovedRes.status, 400)

    const sendRes = await request(app)
      .post(`/api/outreach/drafts/${draftId}/send`)
      .send({
        approved: true,
        cc: 'lead@consultcorp.com',
        bcc: 'audit@consultcorp.com',
        customizedResumeId,
      })

    assert.equal(sendRes.status, 200)
    assert.equal(sendRes.body.sent, true)
    assert.equal(sendRes.body.draft.status, 'sent')
    assert.ok(sendRes.body.draft.messageId)

    const dispatched = sentGmailPayloads.at(-1)
    assert.match(dispatched.decodedMime, /To: rohan\.verma@bluepeaksys\.com/i)
    assert.match(dispatched.decodedMime, /Cc: lead@consultcorp\.com/i)
    assert.match(dispatched.decodedMime, /Bcc: audit@consultcorp\.com/i)
    assert.match(dispatched.decodedMime, /Content-Type: application\/pdf/i)

    // Sync recruiter reply via Gmail REST API over HTTPS
    mockInboxReplyList = [
      {
        id: 'inbound-reply-1',
        snippet: 'Thanks! Please send hourly C2C rate and availability.',
        internalDate: String(Date.now()),
        payload: {
          headers: [
            { name: 'Message-ID', value: '<reply-1@bluepeaksys.com>' },
            { name: 'In-Reply-To', value: `<${sendRes.body.draft.messageId}>` },
            { name: 'References', value: `<${sendRes.body.draft.messageId}>` },
            { name: 'From', value: 'Rohan Verma <rohan.verma@bluepeaksys.com>' },
            { name: 'Subject', value: 'Re: C2C Submission: Priya Nair - Senior Java Developer' },
          ],
        },
      },
    ]

    const syncRes = await request(app).post('/api/outreach/replies/sync').send({})
    assert.equal(syncRes.status, 200)
    assert.equal(syncRes.body.newRepliesCount, 1)

    const draftsAfter = await request(app).get('/api/outreach/drafts')
    const updatedDraft = draftsAfter.body.drafts.find((d) => d.id === draftId)
    assert.equal(updatedDraft.status, 'replied')
    assert.match(updatedDraft.replySnippet, /hourly C2C rate/i)
  })

  it('disconnects Gmail OAuth, revokes tokens, and clears SQLite connection row', async () => {
    const discRes = await request(app).post('/api/auth/google/disconnect').send({})
    assert.equal(discRes.status, 200)
    assert.equal(discRes.body.disconnected, true)
    assert.equal(discRes.body.gmail.connected, false)

    const row = db.prepare('SELECT * FROM google_gmail_connections WHERE id = 1').get()
    assert.equal(row, undefined)

    const outreachAfter = await request(app).get('/api/outreach/gmail/status')
    assert.equal(outreachAfter.body.gmail.sendingEnabled, false)
  })
})
