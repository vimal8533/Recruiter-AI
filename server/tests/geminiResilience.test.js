import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import PDFDocument from 'pdfkit'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'
import {
  computeBackoffDelayMs,
  createFriendlyGeminiError,
  executeWithGeminiResilience,
  parseRetryAfterMs,
} from '../services/geminiResilience.js'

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

describe('Centralized Gemini API Resilience & Fallback', () => {
  let db
  let tempUploadDir

  before(() => {
    db = initDatabase(':memory:')
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiter-ai-resilience-'))
  })

  after(() => {
    db.close()
    fs.rmSync(tempUploadDir, { recursive: true, force: true })
  })

  it('parses Retry-After headers, computes exponential backoff + jitter, and limits retries to max 3', async () => {
    assert.equal(
      parseRetryAfterMs({ headers: { 'retry-after': '2' } }),
      2000,
    )
    assert.equal(
      parseRetryAfterMs({
        message: JSON.stringify({
          error: {
            code: 429,
            details: [{ retryDelay: '3s' }],
          },
        }),
      }),
      3000,
    )

    const d0 = computeBackoffDelayMs(0, 0, {
      baseDelayMs: 100,
      maxDelayMs: 2000,
      randomFn: () => 0.5,
    })
    const d1 = computeBackoffDelayMs(1, 0, {
      baseDelayMs: 100,
      maxDelayMs: 2000,
      randomFn: () => 0.5,
    })
    assert.ok(d1 > d0)
    assert.equal(
      computeBackoffDelayMs(0, 1500, {
        baseDelayMs: 100,
        maxDelayMs: 2000,
        randomFn: () => 0,
      }),
      1500,
    )

    // Verify 3 retries + fallback across models
    const calls = []
    const sleepCalls = []
    const res = await executeWithGeminiResilience({
      primaryModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-2.5-flash-lite'],
      retryConfig: { baseDelayMs: 5, maxDelayMs: 20, randomFn: () => 0 },
      sleepFn: async (ms) => {
        sleepCalls.push(ms)
      },
      invokeModel: async (model) => {
        calls.push(model)
        if (model === 'gemini-3.5-flash-lite') {
          const err = new Error(
            JSON.stringify({
              error: {
                code: 503,
                message: 'This model is currently experiencing high demand.',
                status: 'UNAVAILABLE',
              },
            }),
          )
          err.status = 503
          throw err
        }
        return JSON.stringify({ ok: true })
      },
    })

    // 1 initial + 3 retries on primary = 4 calls, then 1 call on fallback
    assert.deepEqual(calls, [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
    ])
    assert.equal(sleepCalls.length, 3)
    assert.equal(res.modelUsed, 'gemini-2.5-flash-lite')
    assert.equal(res.fallbackUsed, true)
    assert.equal(res.retriesAttempted, 3)
  })

  it('sanitizes raw API JSON & secrets into user-friendly error messages when all models fail', async () => {
    const rawErr = new Error(
      '{"error":{"code":503,"message":"Model unavailable at https://generativelanguage.googleapis.com?key=AIzaSyFakeSecretKey1234567890"}}',
    )
    rawErr.status = 503
    const friendly = createFriendlyGeminiError(rawErr, {
      modelsTried: ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'],
      retriesAttempted: 6,
    })

    assert.equal(friendly.statusCode, 503)
    assert.ok(!friendly.message.includes('{'))
    assert.ok(!friendly.message.includes('AIzaSy'))
    assert.ok(friendly.message.includes('temporarily experiencing high demand'))

    await assert.rejects(
      () =>
        executeWithGeminiResilience({
          primaryModel: 'gemini-3.5-flash-lite',
          fallbackModels: ['gemini-2.5-flash-lite'],
          retryConfig: { baseDelayMs: 1, maxDelayMs: 5 },
          sleepFn: async () => {},
          invokeModel: async () => {
            const err = new Error('Too Many Requests')
            err.status = 429
            throw err
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 429)
        assert.ok(err.message.includes('rate limit reached'))
        return true
      },
    )
  })

  it('retries 503/429/network errors with fallback across discovery, resume AI extraction, matching, ATS customization, and outreach', async () => {
    let postAttempt = 0
    let resumeExtractAttempt = 0
    let matchAttempt = 0
    let customizeAttempt = 0
    let outreachAttempt = 0

    const mockFetchImpl = async (url) => {
      if (url.startsWith('https://remotive.com/api/remote-jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 777,
                title: 'Senior Java Developer (C2C)',
                company_name: 'Atlas Hiring LLC',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: new Date().toISOString(),
                url: 'https://remotive.com/jobs/resilience-c2c-777',
                tags: ['Java', 'Spring Boot'],
                description:
                  '<p>Direct C2C Java Developer role in Austin, TX. Email c2c@atlashiring.com.</p>',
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

    const app = createApp(db, {
      discovery: { fetchImpl: mockFetchImpl },
      candidates: { uploadDir: tempUploadDir },
      gemini: {
        retryConfig: { baseDelayMs: 1, maxDelayMs: 5 },
        sleepFn: async () => {},
        fallbackModels: ['gemini-2.5-flash-lite'],
        generateJson: async ({ prompt, model }) => {
          if (prompt.includes('objective resume parser')) {
            resumeExtractAttempt += 1
            if (resumeExtractAttempt === 1) {
              const netErr = new Error('socket hang up')
              netErr.code = 'ECONNRESET'
              throw netErr
            }
            return JSON.stringify({
              skills: ['Java', 'Spring Boot', 'Docker'],
              experience: '7 years of experience',
              targetRoles: ['Senior Java Developer'],
              workAuthorization: 'US Citizen',
            })
          }

          if (prompt.includes('objective technical recruiting matcher')) {
            matchAttempt += 1
            if (matchAttempt <= 4) {
              const e503 = new Error('{"error":{"code":503,"message":"Overloaded"}}')
              e503.status = 503
              throw e503
            }
            assert.equal(model, 'gemini-2.5-flash-lite')
            const idMatch = prompt.match(/Job ID:\s*(\d+)/)
            return JSON.stringify({
              matches: [
                {
                  jobPostId: Number(idMatch[1]),
                  matchScore: 90,
                  matchedSkills: ['Java', 'Spring Boot'],
                  missingSkills: [],
                  eligibilityStatus: 'Eligible',
                  rationale: 'Strong match using fallback model.',
                },
              ],
            })
          }

          if (prompt.includes('ATS resume tailoring specialist')) {
            customizeAttempt += 1
            if (customizeAttempt === 1) {
              const e429 = new Error('Rate limit exceeded')
              e429.status = 429
              e429.headers = { 'retry-after': '0.002' }
              throw e429
            }
            return JSON.stringify({
              title: 'Tailored Senior Java Developer Resume',
              content: 'PROFESSIONAL SUMMARY\nSenior Java Developer with Java and Spring Boot.',
            })
          }

          if (prompt.includes('Generate a personalized email subject')) {
            outreachAttempt += 1
            if (outreachAttempt === 1) {
              const e503 = new Error('Service Unavailable')
              e503.status = 503
              throw e503
            }
            return JSON.stringify({
              subject: 'C2C Submittal: Dev Patel — Senior Java Developer',
              body: 'Hi Hiring Team,\n\nSharing Dev Patel for your Senior Java Developer C2C role.\n\nBest,',
            })
          }

          postAttempt += 1
          if (postAttempt === 1) {
            const e503 = new Error('Temporary 503 during discovery')
            e503.status = 503
            throw e503
          }
          return JSON.stringify({
            jobTitle: 'Senior Java Developer',
            requiredSkills: ['Java', 'Spring Boot'],
            recruiterName: null,
            company: 'Atlas Hiring LLC',
            recruiterEmail: 'c2c@atlashiring.com',
            location: 'Austin, TX (USA)',
            employmentType: 'C2C',
            classification: 'C2C',
            isUsBased: true,
          })
        },
      },
    })

    // 1. Job Discovery recovers from transient 503
    const discRes = await request(app).post('/api/posts/discover').send({
      keyword: 'Java Developer',
      c2cOnly: true,
      usOnly: true,
    })
    assert.equal(discRes.status, 200)
    assert.equal(discRes.body.importedCount, 1)
    assert.ok(discRes.body.aiMeta.retriesAttempted >= 1)
    const jobId = discRes.body.posts[0].id

    // 2. Candidate + AI Resume Extraction recovers from ECONNRESET
    const pdfBuf = await buildRealPdfBuffer(
      'Dev Patel Senior Java Developer 7 years of experience Java Spring Boot Docker US Citizen',
    )
    const candRes = await request(app)
      .post('/api/candidates')
      .field('name', 'Dev Patel')
      .field('email', 'dev.patel@benchcorp.com')
      .attach('resume', pdfBuf, {
        filename: 'Dev_Patel.pdf',
        contentType: 'application/pdf',
      })
    assert.equal(candRes.status, 201)
    const candId = candRes.body.candidate.id

    const extractAiRes = await request(app)
      .post(`/api/candidates/${candId}/extract-resume`)
      .send({ candidateId: candId })
    assert.equal(extractAiRes.status, 200)
    assert.equal(extractAiRes.body.aiMeta.retriesAttempted, 1)
    assert.ok(extractAiRes.body.candidate.skills.includes('Docker'))

    // 3. Matching exhausts primary 503 retries and succeeds on fallback model
    const matchRes = await request(app)
      .post(`/api/candidates/${candId}/match`)
      .send({ candidateId: candId })
    assert.equal(matchRes.status, 200)
    assert.equal(matchRes.body.aiModel, 'gemini-2.5-flash-lite')
    assert.equal(matchRes.body.aiMeta.fallbackUsed, true)
    assert.equal(matchRes.body.aiMeta.retriesAttempted, 3)

    // 4. ATS Resume customization recovers from 429 with Retry-After
    const customRes = await request(app)
      .post(`/api/candidates/${candId}/resumes/generate`)
      .send({ jobPostId: jobId })
    assert.equal(customRes.status, 201)
    assert.equal(customRes.body.aiMeta.retriesAttempted, 1)

    // 5. Email outreach verifies recruiter-to-job association and recovers from 503
    const statusRes = await request(app).get('/api/outreach/status')
    const atlasRecruiter = statusRes.body.eligibleRecruiters.find(
      (r) => r.email === 'c2c@atlashiring.com',
    )
    const genDraftRes = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: atlasRecruiter.id,
        jobPostId: jobId,
        candidateId: candId,
        customizedResumeId: customRes.body.resume.id,
      })
    assert.equal(genDraftRes.status, 200)
    assert.equal(genDraftRes.body.draft.aiMeta.retriesAttempted, 1)
    assert.equal(genDraftRes.body.draft.sendingEnabled, false)

    // Failing all models never produces fake drafts and preserves DB integrity
    const alwaysFailApp = createApp(db, {
      gemini: {
        retryConfig: { baseDelayMs: 1, maxDelayMs: 5 },
        sleepFn: async () => {},
        fallbackModels: ['gemini-2.5-flash-lite'],
        generateJson: async () => {
          const e503 = new Error('{"error":{"code":503,"message":"Down"}}')
          e503.status = 503
          throw e503
        },
      },
    })
    const failDraft = await request(alwaysFailApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: atlasRecruiter.id,
        jobPostId: jobId,
        candidateId: candId,
      })
    assert.equal(failDraft.status, 503)
    assert.ok(!failDraft.body.draft)
    assert.ok(!failDraft.body.error.message.includes('{"error"'))
  })
})
