import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { createConnection } from '../database/connection.js'
import { initDatabase } from '../database/index.js'
import { applySchema } from '../database/schema.js'
import { getDashboardStats } from '../services/dashboardService.js'
import { assessEmailDeliverability } from '../services/testDataClassifier.js'

describe('Test Data Classification & Non-Deliverable Domain Rules', () => {
  let db
  let app

  before(() => {
    db = initDatabase(':memory:')
    app = createApp(db, {
      gemini: {
        generateJson: async ({ prompt }) => {
          if (prompt.includes('John Smith')) {
            return JSON.stringify({
              jobTitle: 'Senior Java Developer',
              requiredSkills: ['Java', 'Spring Boot', 'Microservices', 'AWS'],
              recruiterName: 'John Smith',
              company: 'ABC Technologies',
              recruiterEmail: 'recruiter@example.com',
              location: 'Austin, Texas, USA',
              employmentType: 'C2C',
              classification: 'C2C',
              isUsBased: true,
            })
          }

          return JSON.stringify({
            jobTitle: 'Cloud Architect (C2C)',
            requiredSkills: ['AWS', 'Terraform'],
            recruiterName: 'Rachel Green',
            company: 'Summit Tech Recruiting',
            recruiterEmail: 'rachel@example.org',
            location: 'Remote US',
            employmentType: 'C2C',
            classification: 'C2C',
            isUsBased: true,
          })
        },
      },
    })
  })

  after(() => {
    db.close()
  })

  it('treats reserved RFC 2606 / 6761 domains as non-deliverable', () => {
    const nonDeliverableCases = [
      'recruiter@example.com',
      'alice@sub.example.org',
      'bob@example.net',
      'carol@vendor.invalid',
      'dave@qa.test',
      'eve@dev.localhost',
      'frank@company.example',
    ]

    for (const email of nonDeliverableCases) {
      const result = assessEmailDeliverability(email)
      assert.equal(result.deliverable, false, `Expected ${email} non-deliverable`)
      assert.equal(result.isReservedDomain, true, `Expected ${email} reserved`)
    }

    const real = assessEmailDeliverability('jane.doe@acmerecruiting.com')
    assert.equal(real.deliverable, true)
    assert.equal(real.isReservedDomain, false)
  })

  it('labels TEST DATA posts and associated recruiter leads as Test Data, excludes from live metrics, and blocks outreach', async () => {
    const importRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText: [
          'TEST DATA - Urgent Hiring: Senior Java Developer',
          'Contract Type: C2C Only',
          'Location: Austin, Texas, USA',
          'Skills: Java, Spring Boot, Microservices, AWS',
          'Recruiter: John Smith',
          'Company: ABC Technologies',
          'Email: recruiter@example.com',
        ].join('\n'),
      })

    assert.equal(importRes.status, 201)
    assert.equal(importRes.body.post.isTestData, true)
    assert.equal(importRes.body.post.emailDeliverable, false)
    assert.equal(importRes.body.isTestData, true)
    assert.equal(importRes.body.emailDeliverable, false)

    // Excluded from live dashboard metrics
    const statsRes = await request(app).get('/api/dashboard/stats')
    assert.equal(statsRes.status, 200)
    assert.equal(statsRes.body.postsFound, 0)
    assert.equal(statsRes.body.recruitersFound, 0)
    assert.equal(statsRes.body.deliverableRecruiters, 0)
    assert.equal(statsRes.body.testCounts.posts, 1)
    assert.equal(statsRes.body.testCounts.recruiters, 1)

    // Recruiter lead labeled Test Data & Outreach Blocked
    const recRes = await request(app).get('/api/recruiters')
    const john = recRes.body.recruiters.find(
      (r) => r.email === 'recruiter@example.com',
    )
    assert.ok(john)
    assert.equal(john.isTestData, true)
    assert.equal(john.status, 'Test Data')
    assert.equal(john.emailDeliverable, false)
    assert.equal(john.outreachBlocked, true)

    // Blocked from email outreach
    const outreachStatus = await request(app).get('/api/outreach/status')
    assert.equal(outreachStatus.status, 200)
    assert.equal(outreachStatus.body.eligibleRecruiters.length, 0)
    assert.ok(
      outreachStatus.body.blockedRecruiters.some(
        (r) => r.email === 'recruiter@example.com' && r.isTestData === true,
      ),
    )

    const validateRes = await request(app)
      .post('/api/outreach/validate')
      .send({ recruiterId: john.id })
    assert.equal(validateRes.status, 403)
  })

  it('marks reserved-domain emails on non-TEST DATA posts as non-deliverable and blocks outreach', async () => {
    const importRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Looking for Cloud Architect with AWS and Terraform on C2C Remote US. Contact Rachel Green at Summit Tech Recruiting via rachel@example.org.',
      })

    assert.equal(importRes.status, 201)
    assert.equal(importRes.body.post.isTestData, false)
    assert.equal(importRes.body.post.emailDeliverable, false)

    const outreachStatus = await request(app).get('/api/outreach/status')
    const rachel = outreachStatus.body.blockedRecruiters.find(
      (r) => r.email === 'rachel@example.org',
    )
    assert.ok(rachel)
    assert.equal(rachel.emailDeliverable, false)
    assert.equal(rachel.outreachBlocked, true)

    const validateEmailRes = await request(app)
      .post('/api/outreach/validate')
      .send({ email: 'rachel@example.org' })
    assert.equal(validateEmailRes.status, 403)
  })

  it('allows genuine deliverable corporate emails in outreach validation while keeping sending disabled', async () => {
    const createRes = await request(app)
      .post('/api/recruiters')
      .send({
        name: 'Jane Doe',
        role: 'C2C Recruiter',
        company: 'Acme Recruiting',
        email: 'jane.doe@acmerecruiting.com',
        location: 'Austin, TX',
        isUsBased: true,
      })

    assert.equal(createRes.status, 201)
    assert.equal(createRes.body.recruiter.isTestData, false)
    assert.equal(createRes.body.recruiter.emailDeliverable, true)
    assert.equal(createRes.body.recruiter.outreachBlocked, false)

    const validateRes = await request(app)
      .post('/api/outreach/validate')
      .send({ recruiterId: createRes.body.recruiter.id })
    assert.equal(validateRes.status, 200)
    assert.equal(validateRes.body.eligible, true)
    assert.equal(validateRes.body.sendingEnabled, false)
  })

  it('corrects legacy John Smith TEST DATA record without deleting genuine records', () => {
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
        source_url TEXT,
        content_hash TEXT,
        recruiter_email TEXT,
        classification TEXT,
        employment_type TEXT,
        required_skills TEXT NOT NULL DEFAULT '[]',
        raw_text TEXT,
        ai_provider TEXT,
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

      INSERT INTO job_posts (title, author_name, agency, contract_type, location, recruiter_email, raw_text, is_sample, source, posted_at)
      VALUES ('Senior Java Developer', 'John Smith', 'ABC Technologies', 'C2C', 'Austin, TX', 'recruiter@example.com', 'TEST DATA - Urgent Hiring: Senior Java Developer', 0, 'manual_import', '2026-12-17T00:00:00Z');

      INSERT INTO job_posts (title, author_name, agency, contract_type, location, recruiter_email, raw_text, is_sample, source, posted_at)
      VALUES ('Staff Java Engineer', 'Real Recruiter', 'Genuine Corp', 'C2C', 'Dallas, TX', 'hiring@genuinecorp.com', 'Hiring Staff Java Engineer on C2C', 0, 'manual_import', '2026-12-17T01:00:00Z');

      INSERT INTO recruiters (name, role, company, email, location, status, is_sample)
      VALUES ('John Smith', 'C2C Recruiter', 'ABC Technologies', 'recruiter@example.com', 'Austin, TX', 'Extracted', 0);

      INSERT INTO recruiters (name, role, company, email, location, status, is_sample)
      VALUES ('Real Recruiter', 'C2C Recruiter', 'Genuine Corp', 'hiring@genuinecorp.com', 'Dallas, TX', 'Extracted', 0);
    `)

    applySchema(legacyDb)

    const john = legacyDb
      .prepare('SELECT * FROM recruiters WHERE email = ?')
      .get('recruiter@example.com')
    assert.equal(john.is_test_data, 1)
    assert.equal(john.status, 'Test Data')
    assert.equal(john.email_deliverable, 0)
    assert.equal(john.outreach_blocked, 1)

    const genuine = legacyDb
      .prepare('SELECT * FROM recruiters WHERE email = ?')
      .get('hiring@genuinecorp.com')
    assert.equal(genuine.is_test_data, 0)
    assert.equal(genuine.status, 'Extracted')
    assert.equal(genuine.email_deliverable, 1)
    assert.equal(genuine.outreach_blocked, 0)

    const stats = getDashboardStats(legacyDb)
    assert.equal(stats.postsFound, 1)
    assert.equal(stats.recruitersFound, 1)
    assert.equal(stats.testCounts.posts, 1)
    assert.equal(stats.testCounts.recruiters, 1)

    legacyDb.close()
  })
})
