import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { createConnection } from '../database/connection.js'
import { initDatabase } from '../database/index.js'
import { applySchema } from '../database/schema.js'
import {
  DEFAULT_GEMINI_MODEL,
  validateExtractedPost,
} from '../services/geminiService.js'

describe('Phase 5: Gemini AI Job Post Import & Activity Logs', () => {
  let db
  let app
  let mockGenerator

  before(() => {
    db = initDatabase(':memory:')
    mockGenerator = async ({ prompt }) => {
      if (prompt.includes('HALLUCINATION_TEST')) {
        return JSON.stringify({
          jobTitle: 'Bench Sales Hotlist Coordinator',
          requiredSkills: ['Bench Sales', 'Hotlist'],
          recruiterName: 'Invented Name',
          company: 'Fake Staffing LLC',
          recruiterEmail: 'invented@fake.invalid',
          location: null,
          employmentType: 'Bench Sales',
          classification: 'Bench Sales',
          isUsBased: true,
        })
      }

      if (prompt.includes('MALFORMED_JSON')) {
        return '{not valid json'
      }

      if (prompt.includes('TORONTO_W2')) {
        return JSON.stringify({
          jobTitle: 'Java Backend Engineer',
          requiredSkills: ['Java', 'Spring Boot'],
          recruiterName: null,
          company: null,
          recruiterEmail: null,
          location: 'Toronto, Canada',
          employmentType: 'W2',
          classification: 'W2',
          isUsBased: false,
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer (C2C)',
        requiredSkills: ['Java', 'Spring Boot', 'AWS'],
        recruiterName: 'Maya Lin',
        company: 'CloudBridge Staffing',
        recruiterEmail: 'maya.lin@cloudbridge.com',
        location: 'Dallas, TX (Remote US)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: {
        generateJson: (args) => mockGenerator(args),
      },
    })
  })

  after(() => {
    db.close()
  })

  it('validates import postText and sourceUrl inputs', async () => {
    const shortRes = await request(app)
      .post('/api/posts/import')
      .send({ postText: 'Too short' })
    assert.equal(shortRes.status, 400)

    const badUrlRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Looking for Senior Java Developer on C2C basis in Dallas TX.',
        sourceUrl: 'ftp://invalid.example.com/post',
      })
    assert.equal(badUrlRes.status, 400)
  })

  it('uses gemini-3.5-flash-lite as the default model and excludes fictional sample records from live metrics', async () => {
    assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite')

    const seenModels = []
    const modelCheckApp = createApp(db, {
      gemini: {
        generateJson: async ({ model }) => {
          seenModels.push(model)
          return JSON.stringify({
            jobTitle: 'Java Contract Role',
            requiredSkills: ['Java'],
            recruiterName: null,
            company: null,
            recruiterEmail: null,
            location: 'Remote US',
            employmentType: 'C2C',
            classification: 'C2C',
            isUsBased: true,
          })
        },
      },
    })

    const statsBefore = await request(modelCheckApp).get(
      '/api/dashboard/stats',
    )
    const initialLiveCount = statsBefore.body.postsFound

    const importRes = await request(modelCheckApp)
      .post('/api/posts/import')
      .send({
        postText:
          'MODEL_CHECK: Seeking Java Contract Role in Remote US on C2C engagement.',
      })
    assert.equal(importRes.status, 201)
    assert.equal(seenModels[0], 'gemini-3.5-flash-lite')

    // Insert a fictional sample post marked with isSample=true and ensure live metrics exclude it
    const samplePostRes = await request(modelCheckApp)
      .post('/api/posts')
      .send({
        title: '[Sample Data] Fictional Test Post',
        description: 'Fictional record for test isolation',
        authorName: 'Sample Author',
        agency: 'Sample Agency',
        contractType: 'C2C',
        keywords: ['C2C'],
        location: 'Remote US',
        isUsBased: true,
        isSample: true,
      })
    assert.equal(samplePostRes.status, 201)

    try {
      const statsAfter = await request(modelCheckApp).get(
        '/api/dashboard/stats',
      )
      assert.equal(statsAfter.body.postsFound, initialLiveCount + 1)
    } finally {
      await request(modelCheckApp).delete(`/api/posts/${importRes.body.post.id}`)
      await request(modelCheckApp).delete(
        `/api/posts/${samplePostRes.body.post.id}`,
      )
    }
  })

  it('returns 503 when GEMINI_API_KEY is missing and logs the failure', async () => {
    const noKeyApp = createApp(db, {
      gemini: {
        config: { geminiApiKey: '', geminiModel: 'gemini-3.5-flash-lite' },
      },
    })

    const res = await request(noKeyApp)
      .post('/api/posts/import')
      .send({
        postText:
          'Urgent C2C requirement for Java Developer in Austin TX for 6 months.',
      })
    assert.equal(res.status, 503)

    const logsRes = await request(noKeyApp).get('/api/activity-logs')
    assert.equal(logsRes.status, 200)
    assert.ok(
      logsRes.body.logs.some((log) => log.action === 'extraction_failed'),
    )
  })

  it('imports post via Gemini, updates dashboard metrics, prevents duplicates, and logs activity', async () => {
    const postText =
      'Hiring Senior Java Developer (Java, Spring Boot, AWS) on C2C in Dallas, TX (Remote US). Contact Maya Lin at CloudBridge Staffing via maya.lin@cloudbridge.com.'
    const sourceUrl = 'https://www.linkedin.com/posts/cloudbridge-java-c2c-1'

    const importRes = await request(app)
      .post('/api/posts/import')
      .send({ postText, sourceUrl })

    assert.equal(importRes.status, 201)
    assert.equal(importRes.body.post.title, 'Senior Java Developer (C2C)')
    assert.equal(importRes.body.post.classification, 'C2C')
    assert.equal(importRes.body.post.isUsBased, true)
    assert.equal(
      importRes.body.post.recruiterEmail,
      'maya.lin@cloudbridge.com',
    )
    assert.equal(importRes.body.post.isSample, false)
    assert.equal(importRes.body.recruiterCreated, true)

    // Dashboard metrics must reflect live imported post and extracted recruiter
    const statsRes = await request(app).get('/api/dashboard/stats')
    assert.equal(statsRes.status, 200)
    assert.equal(statsRes.body.postsFound, 1)
    assert.equal(statsRes.body.recruitersFound, 1)

    // Duplicate by normalized text (extra spaces / casing) must be blocked (409)
    const dupTextRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText: postText.replace('  ', ' ').toLowerCase(),
        sourceUrl: 'https://www.linkedin.com/posts/different-url',
      })
    assert.equal(dupTextRes.status, 409)

    // Duplicate by sourceUrl must also be blocked (409)
    const dupUrlRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Completely different C2C Java Developer requirement text for testing URL uniqueness.',
        sourceUrl,
      })
    assert.equal(dupUrlRes.status, 409)

    // Activity logs must include both post_imported and duplicate_blocked
    const logsRes = await request(app).get('/api/activity-logs')
    assert.equal(logsRes.status, 200)
    assert.ok(logsRes.body.logs.some((l) => l.action === 'post_imported'))
    assert.ok(logsRes.body.logs.some((l) => l.action === 'duplicate_blocked'))
  })

  it('strips hallucinated recruiter details not present in the original post text', async () => {
    const res = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'HALLUCINATION_TEST: Sharing our active Bench Sales Hotlist for US C2C placements.',
      })

    assert.equal(res.status, 201)
    assert.equal(res.body.post.classification, 'Bench Sales')
    assert.equal(res.body.post.authorName, 'Not specified')
    assert.equal(res.body.post.agency, 'Not specified')
    assert.equal(res.body.post.recruiterEmail, null)
    assert.equal(res.body.recruiterCreated, false)

    // Confirm recruitersFound did NOT increment with invented details
    const statsRes = await request(app).get('/api/dashboard/stats')
    assert.equal(statsRes.body.postsFound, 2)
    assert.equal(statsRes.body.recruitersFound, 1)
  })

  it('supports non-US W2 detection and rejects malformed Gemini JSON', async () => {
    const nonUsRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'TORONTO_W2: Seeking W2 Java Backend Engineer with Spring Boot in Toronto, Canada.',
      })
    assert.equal(nonUsRes.status, 201)
    assert.equal(nonUsRes.body.post.classification, 'W2')
    assert.equal(nonUsRes.body.post.isUsBased, false)

    const malformedRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'MALFORMED_JSON: Full-Time Java Developer role for testing malformed AI responses.',
      })
    assert.equal(malformedRes.status, 502)
  })

  it('validateExtractedPost rejects unsupported classifications', () => {
    assert.throws(
      () =>
        validateExtractedPost(
          {
            jobTitle: 'Java Dev',
            requiredSkills: ['Java'],
            recruiterName: null,
            company: null,
            recruiterEmail: null,
            location: null,
            employmentType: 'Freelance',
            classification: 'InvalidCategory',
            isUsBased: true,
          },
          'Java Dev Freelance',
        ),
      /unsupported classification/i,
    )
  })

  it('non-destructively migrates legacy job_posts table without losing records', () => {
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
      INSERT INTO job_posts (title, author_name, agency, contract_type, location, posted_at)
      VALUES ('Legacy Post', 'Author', 'Agency', 'C2C', 'Remote US', '2026-12-01T00:00:00Z');
    `)

    applySchema(legacyDb)
    const count = legacyDb
      .prepare('SELECT COUNT(*) AS count FROM job_posts')
      .get().count
    assert.equal(count, 1)
    legacyDb.close()
  })
})
