import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import mammoth from 'mammoth'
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

async function buildRealDocxBuffer(text) {
  const doc = new Document({
    sections: [
      {
        children: [new Paragraph({ children: [new TextRun(text)] })],
      },
    ],
  })
  return Packer.toBuffer(doc)
}

describe('AI Resume Customization & Candidate-to-Job Matching', () => {
  let db
  let app
  let tempUploadDir
  let liveJobId
  let eligibleRecruiterId
  let capturedPrompts

  before(async () => {
    db = initDatabase(':memory:')
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-match-'))
    capturedPrompts = []

    const mockGemini = async ({ prompt }) => {
      capturedPrompts.push(prompt)

      if (prompt.includes('objective technical recruiting matcher')) {
        return JSON.stringify({
          matches: [
            {
              jobPostId: liveJobId,
              matchScore: 92,
              // Include one hallucinated skill ('Rust') to verify validator strips it!
              matchedSkills: ['Java', 'Spring Boot', 'Kafka', 'Rust'],
              missingSkills: ['Kubernetes'],
              eligibilityStatus: 'Eligible',
              rationale:
                'Strong alignment on Java, Spring Boot, and Kafka with US Citizen authorization.',
            },
          ],
        })
      }

      if (prompt.includes('ATS resume tailoring specialist')) {
        return JSON.stringify({
          title: 'Senior Java Developer — FinTech C2C Tailored Resume',
          content: [
            'CONTACT',
            'Rohan Mehta | rohan.mehta@benchcorp.com | Austin, TX',
            '',
            'PROFESSIONAL SUMMARY',
            'Senior Java Developer with 8 Years of experience in Java, Spring Boot, and Kafka.',
            '',
            'CORE SKILLS',
            '- Java, Spring Boot, Microservices, Kafka, AWS',
            '',
            'WORK AUTHORIZATION & AVAILABILITY',
            '- US Citizen | Immediate | Open to Relocation',
          ].join('\n'),
        })
      }

      if (prompt.includes('Generate a personalized email subject')) {
        return JSON.stringify({
          subject: 'C2C Submittal: Rohan Mehta — Senior Java Developer',
          body: 'Hi FinTech Hiring team,\n\nSharing Rohan Mehta (US Citizen) tailored for your Senior Java Developer C2C role.\n\nBest,\n[Your Consulting Corp]',
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer',
        requiredSkills: ['Java', 'Spring Boot', 'Kafka', 'Kubernetes'],
        recruiterName: 'Dana Brooks',
        company: 'FinTech Hiring Inc',
        recruiterEmail: 'dana@fintechhiring.com',
        location: 'Austin, TX (USA)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: { generateJson: mockGemini },
      candidates: { uploadDir: tempUploadDir },
    })

    const postRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Senior Java Developer (C2C) in Austin, TX (USA). Skills: Java, Spring Boot, Kafka, Kubernetes. Contact Dana Brooks at FinTech Hiring Inc via dana@fintechhiring.com.',
      })
    assert.equal(postRes.status, 201)
    liveJobId = postRes.body.post.id

    const statusRes = await request(app).get('/api/outreach/status')
    eligibleRecruiterId = statusRes.body.eligibleRecruiters[0].id
  })

  after(() => {
    db.close()
    fs.rmSync(tempUploadDir, { recursive: true, force: true })
  })

  it('extracts text from real PDF and DOCX resumes, runs matching, strips hallucinated matchedSkills, customizes, edits, exports PDF/DOCX, and integrates with Outreach', async () => {
    const originalPdf = await buildRealPdfBuffer(
      'Rohan Mehta Senior Java Developer Spring Boot Kafka AWS 8 Years US Citizen',
    )

    const createRes = await request(app)
      .post('/api/candidates')
      .field('name', 'Rohan Mehta')
      .field('email', 'rohan.mehta@benchcorp.com')
      .field('location', 'Austin, TX')
      .field('experience', '8 Years')
      .field('skills', 'Java, Spring Boot, Microservices')
      .field('targetRoles', 'Senior Java Developer')
      .field('workAuthorization', 'US Citizen')
      .field('relocation', 'Open')
      .field('availability', 'Immediate')
      .attach('resume', originalPdf, {
        filename: 'Rohan_Original.pdf',
        contentType: 'application/pdf',
      })

    assert.equal(createRes.status, 201)
    const cand = createRes.body.candidate
    assert.equal(cand.hasResumeText, true)
    assert.ok(cand.resumeText.includes('Kafka'))

    // Run Candidate-to-Job Matching
    const matchRes = await request(app).post(`/api/candidates/${cand.id}/match`)
    assert.equal(matchRes.status, 200)
    assert.equal(matchRes.body.matches.length, 1)
    const match = matchRes.body.matches[0]
    assert.equal(match.matchScore, 92)
    assert.equal(match.eligibilityStatus, 'Eligible')
    // 'Rust' was hallucinated in mock output and MUST be stripped, while 'Kafka' from PDF text is preserved!
    assert.deepEqual(match.matchedSkills, ['Java', 'Spring Boot', 'Kafka'])
    assert.deepEqual(match.missingSkills, ['Kubernetes'])

    // Verify match persisted in SQLite
    const listMatchesRes = await request(app).get(
      `/api/candidates/${cand.id}/matches`,
    )
    assert.equal(listMatchesRes.status, 200)
    assert.equal(listMatchesRes.body.matches.length, 1)

    // Generate Customized ATS Resume v1
    const genResumeRes = await request(app)
      .post(`/api/candidates/${cand.id}/resumes/generate`)
      .send({ jobPostId: liveJobId })
    assert.equal(genResumeRes.status, 201)
    const resumeV1 = genResumeRes.body.resume
    assert.equal(resumeV1.versionNumber, 1)
    assert.ok(resumeV1.content.includes('Spring Boot'))

    // Verify original uploaded PDF is preserved untouched
    const origDl = await request(app).get(`/api/candidates/${cand.id}/resume`)
    assert.equal(origDl.status, 200)
    assert.deepEqual(origDl.body, originalPdf)

    // Edit Customized Resume v1
    const editRes = await request(app)
      .put(`/api/candidates/${cand.id}/resumes/${resumeV1.id}`)
      .send({
        title: 'Senior Java Developer — Edited ATS Resume',
        content: `${resumeV1.content}\n- Immediate C2C Availability`,
      })
    assert.equal(editRes.status, 200)
    assert.ok(editRes.body.resume.content.includes('Immediate C2C Availability'))

    // Export Customized Resume as PDF (%PDF-) and DOCX (PK\x03\x04)
    const pdfExport = await request(app)
      .get(`/api/candidates/${cand.id}/resumes/${resumeV1.id}/export`)
      .query({ format: 'pdf' })
    assert.equal(pdfExport.status, 200)
    assert.equal(pdfExport.headers['x-content-type-options'], 'nosniff')
    assert.equal(pdfExport.body.subarray(0, 5).toString('utf8'), '%PDF-')

    const docxExport = await request(app)
      .get(`/api/candidates/${cand.id}/resumes/${resumeV1.id}/export`)
      .query({ format: 'docx' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })
    assert.equal(docxExport.status, 200)
    assert.deepEqual(
      docxExport.body.subarray(0, 4),
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    )
    const parsedDocx = await mammoth.extractRawText({ buffer: docxExport.body })
    assert.ok(parsedDocx.value.includes('Immediate C2C Availability'))

    const badFormat = await request(app)
      .get(`/api/candidates/${cand.id}/resumes/${resumeV1.id}/export`)
      .query({ format: 'exe' })
    assert.equal(badFormat.status, 400)

    // Also test replacing candidate original resume with a real DOCX and verifying text extraction
    const newDocx = await buildRealDocxBuffer(
      'Rohan Mehta Java 17 Spring Cloud Docker US Citizen',
    )
    const updateCandRes = await request(app)
      .put(`/api/candidates/${cand.id}`)
      .field('name', 'Rohan Mehta')
      .field('email', 'rohan.mehta@benchcorp.com')
      .field('skills', 'Java, Spring Boot')
      .attach('resume', newDocx, {
        filename: 'Rohan_Original.docx',
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
    assert.equal(updateCandRes.status, 200)
    assert.ok(updateCandRes.body.candidate.resumeText.includes('Docker'))

    // Integrate selected candidate + customized resume into Email Outreach
    const draftGenRes = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId: liveJobId,
        candidateId: cand.id,
        customizedResumeId: resumeV1.id,
      })
    assert.equal(draftGenRes.status, 200)
    assert.equal(draftGenRes.body.draft.customizedResumeId, resumeV1.id)
    assert.equal(draftGenRes.body.draft.sendingEnabled, false)

    const lastPrompt = capturedPrompts[capturedPrompts.length - 1]
    assert.ok(lastPrompt.includes('Customized Resume (v1'))
    assert.ok(lastPrompt.includes('Immediate C2C Availability'))

    const saveDraftRes = await request(app).post('/api/outreach/drafts').send({
      recruiterId: eligibleRecruiterId,
      jobPostId: liveJobId,
      candidateId: cand.id,
      customizedResumeId: resumeV1.id,
      subject: draftGenRes.body.draft.subject,
      body: draftGenRes.body.draft.body,
      aiGenerated: true,
      aiModel: draftGenRes.body.draft.aiModel,
    })
    assert.equal(saveDraftRes.status, 201)
    assert.equal(saveDraftRes.body.draft.customizedResumeId, resumeV1.id)
    assert.equal(saveDraftRes.body.draft.customizedResumeVersion, 1)
    assert.equal(saveDraftRes.body.draft.reviewStatus, 'pending_review')

    // Activity logs recorded matching, customization, update, and export
    const logsRes = await request(app).get('/api/activity-logs')
    const actions = logsRes.body.logs.map((l) => l.action)
    assert.ok(actions.includes('candidate_jobs_matched'))
    assert.ok(actions.includes('resume_customized'))
    assert.ok(actions.includes('resume_updated'))
    assert.ok(actions.includes('resume_exported'))
  })

  it('handles JSON body normalization, validates match params, and extracts factual skills/experience when profile fields are empty', async () => {
    const resumeDocx = await buildRealDocxBuffer(
      'Ananya Rao — Senior Java Developer with 7 years of experience. Skills: Java, Spring Boot, Kafka, PostgreSQL, Docker. Work Authorization: Green Card.',
    )

    // Create candidate with empty skills, experience, targetRoles, and workAuthorization
    const createRes = await request(app)
      .post('/api/candidates')
      .field('name', 'Ananya Rao')
      .field('email', 'ananya.rao@benchcorp.com')
      .field('location', 'Dallas, TX')
      .attach('resume', resumeDocx, {
        filename: 'Ananya_Original.docx',
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })

    assert.equal(createRes.status, 201)
    const cand = createRes.body.candidate
    assert.equal(cand.experience, '7 years of experience')
    assert.equal(cand.workAuthorization, 'Green Card')
    assert.ok(cand.skills.includes('Java'))
    assert.ok(cand.skills.includes('Spring Boot'))
    assert.ok(cand.skills.includes('Kafka'))
    assert.ok(!cand.skills.includes('JavaScript'))
    assert.ok(cand.targetRoles.includes('Senior Java Developer'))

    // 1. JSON "null" body (from older clients calling axios.post(url, null)) should not return Malformed JSON error
    const nullBodyRes = await request(app)
      .post(`/api/candidates/${cand.id}/match`)
      .set('Content-Type', 'application/json')
      .send('null')
    assert.equal(nullBodyRes.status, 200)
    assert.ok(Array.isArray(nullBodyRes.body.matches))
    assert.equal(nullBodyRes.body.candidate.id, cand.id)

    // 2. Explicit valid JSON object payload succeeds
    const validObjRes = await request(app)
      .post(`/api/candidates/${cand.id}/match`)
      .set('Content-Type', 'application/json')
      .send({ candidateId: cand.id })
    assert.equal(validObjRes.status, 200)
    assert.equal(validObjRes.body.matches.length, 1)

    // 3. Mismatched body candidateId, invalid ID param, and truly broken JSON syntax fail with 400
    const mismatchRes = await request(app)
      .post(`/api/candidates/${cand.id}/match`)
      .send({ candidateId: cand.id + 999 })
    assert.equal(mismatchRes.status, 400)

    const badIdRes = await request(app)
      .post('/api/candidates/abc/match')
      .send({})
    assert.equal(badIdRes.status, 400)

    const brokenJsonRes = await request(app)
      .post(`/api/candidates/${cand.id}/match`)
      .set('Content-Type', 'application/json')
      .send('{broken')
    assert.equal(brokenJsonRes.status, 400)
    assert.equal(brokenJsonRes.body.error.message, 'Malformed JSON request body.')

    // Original DOCX file preserved untouched
    const origDl = await request(app)
      .get(`/api/candidates/${cand.id}/resume`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })
    assert.equal(origDl.status, 200)
    assert.deepEqual(origDl.body, resumeDocx)
  })
})
