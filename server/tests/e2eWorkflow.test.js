import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import mammoth from 'mammoth'
import PDFDocument from 'pdfkit'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import request from 'supertest'
import { createServer as createViteServer } from 'vite'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'
import { assessEmailDeliverability } from '../services/testDataClassifier.js'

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

function parseCookies(setCookieHeaders = []) {
  const jar = []
  for (const header of setCookieHeaders) {
    const pair = header.split(';')[0]
    if (pair) jar.push(pair)
  }
  return jar.join('; ')
}

describe('End-to-End Platform QA & Integration Workflow', () => {
  let db
  let app
  let vite
  let tempUploadDir

  before(async () => {
    db = initDatabase(':memory:')
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-e2e-'))
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    })

    const mockFetchImpl = async (url) => {
      if (url.startsWith('https://www.linkedin.com/oauth/v2/accessToken')) {
        return new Response(
          JSON.stringify({
            access_token: 'secret-li-access-token-do-not-expose',
            expires_in: 3600,
            scope: 'openid profile email',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.startsWith('https://api.linkedin.com/v2/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'li-sub-e2e-001',
            name: 'Vimal Kumar',
            email: 'vimal@consultingcorp.com',
            picture: 'https://media.licdn.com/e2e.jpg',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.startsWith('https://remotive.com/api/remote-jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 901,
                title: 'Senior Java Developer (Corp-to-Corp / C2C)',
                company_name: 'Summit Tech Staffing',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: new Date().toISOString(),
                url: 'https://remotive.com/jobs/e2e-java-c2c',
                tags: ['Java', 'Spring Boot', 'Kafka'],
                description:
                  '<p>Corp-to-Corp / C2C Senior Java Developer with 6+ years in Java, Spring Boot, Kafka. Send resumes to vendors@summittechstaffing.com.</p>',
              },
              {
                id: 902,
                title: 'JavaScript React Engineer (Contract)',
                company_name: 'WebFront LLC',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: new Date().toISOString(),
                url: 'https://remotive.com/jobs/e2e-js-contract',
                tags: ['JavaScript', 'React'],
                description:
                  '<p>Contract JavaScript Engineer. No C2C accepted.</p>',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ jobs: [], data: [], hits: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const mockGemini = async ({ prompt }) => {
      if (prompt.includes('objective technical recruiting matcher')) {
        const postIdMatch = prompt.match(/Job ID:\s*(\d+)/)
        const postId = postIdMatch ? Number(postIdMatch[1]) : 1
        return JSON.stringify({
          matches: [
            {
              jobPostId: postId,
              matchScore: 89,
              matchedSkills: ['Java', 'Spring Boot', 'Kafka'],
              missingSkills: ['Kubernetes'],
              eligibilityStatus: 'Eligible',
              rationale:
                'Strong Java/Spring Boot/Kafka skill match, 8 years experience, and US Citizen C2C eligibility.',
            },
          ],
        })
      }

      if (prompt.includes('ATS resume tailoring specialist')) {
        return JSON.stringify({
          title: 'Senior Java Developer — Summit Tech C2C ATS Resume',
          content: [
            'PROFESSIONAL SUMMARY',
            'Senior Java Developer with 8 years of experience delivering Spring Boot and Kafka systems.',
            '',
            'CORE SKILLS',
            '- Java, Spring Boot, Kafka, PostgreSQL, Docker',
            '',
            'WORK AUTHORIZATION',
            '- US Citizen',
          ].join('\n'),
        })
      }

      if (prompt.includes('Generate a personalized email subject')) {
        return JSON.stringify({
          subject: 'C2C Submittal: Priya Nair — Senior Java Developer',
          body: 'Hi [Recruiter Name],\n\nSharing Priya Nair (US Citizen) with 8 years of Java, Spring Boot, and Kafka experience.\n\nBest regards,',
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer',
        requiredSkills: ['Java', 'Spring Boot', 'Kafka'],
        recruiterName: null,
        company: 'Summit Tech Staffing',
        recruiterEmail: 'vendors@summittechstaffing.com',
        location: 'Austin, TX (USA)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      linkedInAuth: {
        config: {
          nodeEnv: 'test',
          linkedInClientId: 'test-li-client-id',
          linkedInClientSecret: 'test-li-client-secret-keep-private',
          linkedInRedirectUri: 'http://localhost:5000/api/auth/linkedin/callback',
          frontendUrl: 'http://localhost:5173',
          sessionSecret: 'test-session-secret-key-for-hmac',
        },
        fetchImpl: mockFetchImpl,
      },
      discovery: { fetchImpl: mockFetchImpl },
      gemini: { generateJson: mockGemini },
      candidates: { uploadDir: tempUploadDir },
    })
  })

  after(async () => {
    await vite.close()
    db.close()
    fs.rmSync(tempUploadDir, { recursive: true, force: true })
  })

  it('completes full OAuth, discovery, candidate extraction, matching, resume customization, outreach approval/rejection, and UI safeguard checks', async () => {
    // 1. Verify DemoBanner & Manual Review Mode wording in UI components (no Frontend Foundation Mode)
    const bannerMod = await vite.ssrLoadModule('/src/components/ui/DemoBanner.jsx')
    const DemoBanner = bannerMod.default
    const bannerHtml = renderToStaticMarkup(React.createElement(DemoBanner))
    assert.ok(bannerHtml.includes('Manual Review Mode'))
    assert.ok(!bannerHtml.includes('Frontend Foundation Mode'))

    // 2. Verify automated noreply mailboxes are classified non-deliverable
    assert.equal(assessEmailDeliverability('noreply@company.com').deliverable, false)
    assert.equal(assessEmailDeliverability('vendors@summittechstaffing.com').deliverable, true)

    // 3. LinkedIn OAuth login -> callback -> persistent status -> disconnect (no secrets leaked)
    const loginRes = await request(app).get('/api/auth/linkedin/login')
    assert.equal(loginRes.status, 302)
    const stateCookieJar = parseCookies(loginRes.headers['set-cookie'])
    const authUrl = new URL(loginRes.headers.location)
    const state = authUrl.searchParams.get('state')

    const callbackRes = await request(app)
      .get('/api/auth/linkedin/callback')
      .set('Cookie', stateCookieJar)
      .query({ code: 'li-e2e-code', state })
    assert.equal(callbackRes.status, 302)
    const sessionJar = parseCookies(callbackRes.headers['set-cookie'])

    const liStatus = await request(app)
      .get('/api/auth/linkedin/status')
      .set('Cookie', sessionJar)
    assert.equal(liStatus.status, 200)
    assert.equal(liStatus.body.connected, true)
    assert.equal(liStatus.body.user.name, 'Vimal Kumar')
    assert.ok(!JSON.stringify(liStatus.body).includes('secret-li-access-token'))
    assert.ok(!JSON.stringify(liStatus.body).includes('test-li-client-secret'))

    // 4. Real Job Discovery (Java Developer + C2C only skips JavaScript & plain Contract)
    const discoverRes = await request(app).post('/api/posts/discover').send({
      keyword: 'Java Developer',
      c2cOnly: true,
      usOnly: true,
      last24Hours: true,
      limit: 5,
    })
    assert.equal(discoverRes.status, 200)
    assert.equal(discoverRes.body.importedCount, 1)
    const jobPost = discoverRes.body.posts[0]
    assert.equal(jobPost.classification, 'C2C')
    assert.equal(jobPost.recruiterEmail, 'vendors@summittechstaffing.com')
    assert.equal(jobPost.sourceUrl, 'https://remotive.com/jobs/e2e-java-c2c')

    // Re-running discovery blocks duplicate
    const dupDiscover = await request(app).post('/api/posts/discover').send({
      keyword: 'Java Developer',
      c2cOnly: true,
      usOnly: true,
      last24Hours: true,
      limit: 5,
    })
    assert.equal(dupDiscover.body.importedCount, 0)
    assert.equal(dupDiscover.body.skippedDuplicates, 1)

    // 5. Candidate upload with empty profile fields extracts factual PDF/DOCX data & matches job
    const pdfResume = await buildRealPdfBuffer(
      'Priya Nair - Senior Java Developer with 8 years of experience. Skills: Java, Spring Boot, Kafka, Docker. US Citizen.',
    )
    const candCreate = await request(app)
      .post('/api/candidates')
      .field('name', 'Priya Nair')
      .field('email', 'priya.nair@consultingcorp.com')
      .field('location', 'Austin, TX')
      .attach('resume', pdfResume, {
        filename: 'Priya_Original.pdf',
        contentType: 'application/pdf',
      })
    assert.equal(candCreate.status, 201)
    const candidate = candCreate.body.candidate
    assert.equal(candidate.experience, '8 years of experience')
    assert.equal(candidate.workAuthorization, 'US Citizen')
    assert.ok(candidate.skills.includes('Kafka'))

    const matchRes = await request(app)
      .post(`/api/candidates/${candidate.id}/match`)
      .send({ candidateId: candidate.id })
    assert.equal(matchRes.status, 200)
    assert.equal(matchRes.body.matches.length, 1)
    assert.equal(matchRes.body.matches[0].matchScore, 89)
    assert.deepEqual(matchRes.body.matches[0].missingSkills, ['Kubernetes'])

    // 6. Customize resume, edit, export DOCX, and verify original PDF preserved
    const customRes = await request(app)
      .post(`/api/candidates/${candidate.id}/resumes/generate`)
      .send({ jobPostId: jobPost.id })
    assert.equal(customRes.status, 201)
    const resumeId = customRes.body.resume.id

    const docxExport = await request(app)
      .get(`/api/candidates/${candidate.id}/resumes/${resumeId}/export`)
      .query({ format: 'docx' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })
    assert.equal(docxExport.status, 200)
    const docxParsed = await mammoth.extractRawText({ buffer: docxExport.body })
    assert.ok(docxParsed.value.includes('Spring Boot'))

    const origPdfRes = await request(app).get(`/api/candidates/${candidate.id}/resume`)
    assert.deepEqual(origPdfRes.body, pdfResume)

    // 7. Outreach generation (Hi Hiring Team greeting + attachment), Save, Approve, Reject, Delete
    const outreachStatus = await request(app).get('/api/outreach/status')
    const recruiter = outreachStatus.body.eligibleRecruiters.find(
      (r) => r.email === 'vendors@summittechstaffing.com',
    )
    assert.ok(recruiter)

    const genDraft = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: recruiter.id,
        jobPostId: jobPost.id,
        candidateId: candidate.id,
        customizedResumeId: resumeId,
        attachmentType: 'customized_resume',
      })
    assert.equal(genDraft.status, 200)
    assert.ok(genDraft.body.draft.body.startsWith('Hi Hiring Team,'))
    assert.equal(genDraft.body.draft.attachmentType, 'customized_resume')

    // Also test original_resume attachment validation & persistence
    const savedOrigAttachmentDraft = await request(app)
      .post('/api/outreach/drafts')
      .send({
        recruiterId: recruiter.id,
        jobPostId: jobPost.id,
        candidateId: candidate.id,
        attachmentType: 'original_resume',
        subject: genDraft.body.draft.subject,
        body: genDraft.body.draft.body,
        aiGenerated: true,
        aiModel: genDraft.body.draft.aiModel,
      })
    assert.equal(savedOrigAttachmentDraft.status, 201)
    assert.equal(savedOrigAttachmentDraft.body.draft.attachmentType, 'original_resume')
    assert.equal(savedOrigAttachmentDraft.body.draft.attachmentName, 'Priya_Original.pdf')

    const draftId = savedOrigAttachmentDraft.body.draft.id
    const approveRes = await request(app)
      .patch(`/api/outreach/drafts/${draftId}/approve`)
      .send({})
    assert.equal(approveRes.status, 200)
    assert.equal(approveRes.body.draft.reviewStatus, 'approved')
    assert.equal(approveRes.body.sendingEnabled, false)

    const rejectRes = await request(app)
      .patch(`/api/outreach/drafts/${draftId}/reject`)
      .send({ reason: 'Hold submittal' })
    assert.equal(rejectRes.status, 200)
    assert.equal(rejectRes.body.draft.reviewStatus, 'rejected')

    const statsAfter = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfter.body.postsFound, 1)
    assert.equal(statsAfter.body.recruitersFound, 1)
    assert.equal(statsAfter.body.candidatesCount, 1)
    assert.equal(statsAfter.body.emailsSent, 0)
    assert.equal(statsAfter.body.pendingEmails, 0)
  })
})
