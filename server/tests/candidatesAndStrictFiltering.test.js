import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'
import { isBenchMarketingOrHotlist } from '../services/classificationRules.js'

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
}

describe('Candidate Management, Resume Upload Security & Strict Filtering', () => {
  let db
  let app
  let tempUploadDir
  let capturedPrompts

  before(() => {
    db = initDatabase(':memory:')
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-test-'))
    capturedPrompts = []

    const mockFetchImpl = async (url) => {
      if (url.startsWith('https://remotive.com/api/remote-jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 501,
                title: 'Senior Java Developer (Hotlist for C2C)',
                company_name: 'Bench Partners',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/hotlist-java-501',
                tags: ['Java', 'Hotlist'],
                description:
                  '<p>Sharing our bench hotlist of available Java consultants for C2C placements.</p>',
              },
              {
                id: 502,
                title: 'Bench Sales Java Developer Consultant',
                company_name: 'Bench Marketing LLC',
                candidate_required_location: 'Dallas, TX (USA)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/bench-sales-502',
                tags: ['Java', 'Bench Sales'],
                description:
                  '<p>Bench marketing available Java Developer on our bench for C2C.</p>',
              },
              {
                id: 503,
                title: 'Senior Java Developer (C2C Contract)',
                company_name: 'FinTech Hiring Co',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/real-java-c2c-503',
                tags: ['Java', 'Spring Boot', 'Kafka'],
                description:
                  '<p>Direct C2C hiring for Senior Java Developer in Austin, TX. Contact talent@fintechhiring.com.</p>',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.startsWith('https://jobicy.com/api/v2/remote-jobs')) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.startsWith('https://www.arbeitnow.com/api/job-board-api')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.startsWith('https://hn.algolia.com/api/v1/search_by_date')) {
        return new Response(JSON.stringify({ hits: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const mockGemini = async ({ prompt }) => {
      capturedPrompts.push(prompt)

      if (prompt.includes('Generate a personalized email subject')) {
        return JSON.stringify({
          subject: 'C2C Submittal: Aarav Sharma — Senior Java Developer',
          body: 'Hi FinTech Hiring team,\n\nSharing Aarav Sharma (US Citizen, Immediate availability) for your Senior Java Developer C2C role.\n\nBest regards,\n[Your Consulting Corp]',
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer',
        requiredSkills: ['Java', 'Spring Boot', 'Kafka'],
        recruiterName: null,
        company: 'FinTech Hiring Co',
        recruiterEmail: 'talent@fintechhiring.com',
        location: 'Austin, TX (USA)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: { generateJson: mockGemini },
      discovery: { fetchImpl: mockFetchImpl },
      candidates: { uploadDir: tempUploadDir },
    })
  })

  after(() => {
    db.close()
    fs.rmSync(tempUploadDir, { recursive: true, force: true })
  })

  it('excludes bench marketing and hotlist posts from C2C hiring discovery results', async () => {
    assert.equal(
      isBenchMarketingOrHotlist(
        'Sharing our bench hotlist for C2C',
        'Java Developer',
      ),
      true,
    )

    const res = await request(app).post('/api/posts/discover').send({
      keyword: 'Java Developer',
      c2cOnly: true,
      usOnly: true,
      last24Hours: true,
      limit: 10,
    })

    assert.equal(res.status, 200)
    assert.equal(res.body.importedCount, 1)
    assert.equal(
      res.body.posts[0].sourceUrl,
      'https://remotive.com/jobs/real-java-c2c-503',
    )
  })

  it('validates candidate inputs and rejects spoofed or invalid resume file uploads', async () => {
    const badInput = await request(app).post('/api/candidates').send({
      name: '',
      email: 'not-an-email',
      linkedinUrl: 'ftp://bad-url',
    })
    assert.equal(badInput.status, 400)
    assert.ok(badInput.body.error.details.length >= 3)

    // Spoofed PDF (plain text instead of %PDF- signature)
    const spoofedPdf = await request(app)
      .post('/api/candidates')
      .field('name', 'Spoof Tester')
      .field('email', 'spoof@consulting.com')
      .attach('resume', Buffer.from('NOT_A_REAL_PDF_FILE'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      })
    assert.equal(spoofedPdf.status, 400)

    // Disallowed extension (.exe)
    const exeUpload = await request(app)
      .post('/api/candidates')
      .field('name', 'Exe Tester')
      .field('email', 'exe@consulting.com')
      .attach('resume', Buffer.from('MZ...'), {
        filename: 'malware.exe',
        contentType: 'application/octet-stream',
      })
    assert.equal(exeUpload.status, 400)

    // Ensure zero files were written to disk for rejected uploads
    assert.equal(fs.readdirSync(tempUploadDir).length, 0)
  })

  it('supports full Candidate CRUD, secure PDF/DOCX uploads, Dashboard count, and Email Outreach candidate context', async () => {
    const statsInitial = await request(app).get('/api/dashboard/stats')
    assert.equal(statsInitial.body.candidatesCount, 0)

    // 1. Create candidate with valid PDF (%PDF-)
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')
    const createRes = await request(app)
      .post('/api/candidates')
      .field('name', 'Aarav Sharma')
      .field('email', 'aarav.sharma@benchcorp.com')
      .field('phone', '+1-512-555-0142')
      .field('linkedinUrl', 'https://www.linkedin.com/in/aarav-sharma')
      .field('location', 'Austin, TX')
      .field('experience', '9 Years')
      .field('skills', 'Java, Spring Boot, Microservices, Kafka')
      .field('targetRoles', 'Senior Java Developer, Backend Architect')
      .field('workAuthorization', 'US Citizen')
      .field('relocation', 'Open')
      .field('availability', 'Immediate')
      .attach('resume', pdfBytes, {
        filename: 'Aarav_Sharma_Resume.pdf',
        contentType: 'application/pdf',
      })

    assert.equal(createRes.status, 201)
    const cand = createRes.body.candidate
    assert.equal(cand.name, 'Aarav Sharma')
    assert.deepEqual(cand.skills, [
      'Java',
      'Spring Boot',
      'Microservices',
      'Kafka',
    ])
    assert.equal(cand.workAuthorization, 'US Citizen')
    assert.equal(cand.resume.originalName, 'Aarav_Sharma_Resume.pdf')
    assert.equal(fs.readdirSync(tempUploadDir).length, 1)

    // Duplicate email rejected with 409
    const dupRes = await request(app).post('/api/candidates').send({
      name: 'Duplicate',
      email: 'aarav.sharma@benchcorp.com',
    })
    assert.equal(dupRes.status, 409)

    // Dashboard candidatesCount updated dynamically
    const statsAfterCreate = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterCreate.body.candidatesCount, 1)

    // Download PDF securely
    const dlPdfRes = await request(app).get(`/api/candidates/${cand.id}/resume`)
    assert.equal(dlPdfRes.status, 200)
    assert.equal(dlPdfRes.headers['x-content-type-options'], 'nosniff')

    // 2. Update candidate with valid DOCX (PK\x03\x04) replacing old PDF
    const docxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
    const updateRes = await request(app)
      .put(`/api/candidates/${cand.id}`)
      .field('name', 'Aarav Sharma')
      .field('email', 'aarav.sharma@benchcorp.com')
      .field('phone', '+1-512-555-0142')
      .field('linkedinUrl', 'https://www.linkedin.com/in/aarav-sharma')
      .field('location', 'Dallas, TX')
      .field('experience', '9+ Years')
      .field('skills', 'Java, Spring Boot, AWS, Kafka')
      .field('targetRoles', 'Senior Java Developer')
      .field('workAuthorization', 'US Citizen')
      .field('relocation', 'Remote Only')
      .field('availability', 'Immediate')
      .attach('resume', docxBytes, {
        filename: 'Aarav_Sharma_2026.docx',
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })

    assert.equal(updateRes.status, 200)
    assert.equal(updateRes.body.candidate.location, 'Dallas, TX')
    assert.equal(
      updateRes.body.candidate.resume.originalName,
      'Aarav_Sharma_2026.docx',
    )
    // Old PDF deleted, only 1 DOCX file on disk
    assert.equal(fs.readdirSync(tempUploadDir).length, 1)

    // 3. Search candidates
    const listRes = await request(app)
      .get('/api/candidates')
      .query({ q: 'Kafka' })
    assert.equal(listRes.status, 200)
    assert.equal(listRes.body.candidates.length, 1)

    // 4. Use selected candidate in Email Outreach draft generation & save
    const outreachStatus = await request(app).get('/api/outreach/status')
    const recruiterId = outreachStatus.body.eligibleRecruiters[0].id
    const postsRes = await request(app)
      .get('/api/posts')
      .query({ includeSample: 'false' })
    const jobPostId = postsRes.body.posts[0].id

    const genRes = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId,
        jobPostId,
        candidateId: cand.id,
      })
    assert.equal(genRes.status, 200)
    assert.equal(genRes.body.draft.candidateId, cand.id)
    assert.equal(genRes.body.draft.candidateName, 'Aarav Sharma')
    assert.equal(genRes.body.draft.sendingEnabled, false)

    const lastPrompt = capturedPrompts[capturedPrompts.length - 1]
    assert.ok(lastPrompt.includes('Candidate Name: Aarav Sharma'))
    assert.ok(lastPrompt.includes('Work Authorization: US Citizen'))
    assert.ok(lastPrompt.includes('NEVER invent candidate years'))

    const saveDraftRes = await request(app).post('/api/outreach/drafts').send({
      recruiterId,
      jobPostId,
      candidateId: cand.id,
      subject: genRes.body.draft.subject,
      body: genRes.body.draft.body,
      aiGenerated: true,
      aiModel: genRes.body.draft.aiModel,
    })
    assert.equal(saveDraftRes.status, 201)
    assert.equal(saveDraftRes.body.draft.candidateId, cand.id)
    assert.equal(saveDraftRes.body.draft.candidateName, 'Aarav Sharma')

    // 5. Delete candidate cleans up disk file and updates Dashboard count
    const delRes = await request(app).delete(`/api/candidates/${cand.id}`)
    assert.equal(delRes.status, 200)
    assert.equal(fs.readdirSync(tempUploadDir).length, 0)

    const statsAfterDelete = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterDelete.body.candidatesCount, 0)
  })
})
