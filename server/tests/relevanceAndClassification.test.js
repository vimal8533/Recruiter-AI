import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { createConnection } from '../database/connection.js'
import { initDatabase } from '../database/index.js'
import { applySchema } from '../database/schema.js'
import {
  determineClassificationFromSource,
  hasUsLocationEvidence,
  isRoleRelevantToKeyword,
} from '../services/classificationRules.js'
import { validateExtractedPost } from '../services/geminiService.js'

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
}

describe('Job Discovery Relevance, Strict C2C Classification & Revalidation', () => {
  let db
  let app

  before(() => {
    db = initDatabase(':memory:')

    const mockFetchImpl = async (url) => {
      if (url.startsWith('https://remotive.com/api/remote-jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 1,
                title: 'Senior JavaScript Developer (React / Node.js)',
                company_name: 'JS Studio',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/js-dev-1',
                tags: ['JavaScript', 'React'],
                description:
                  '<p>C2C JavaScript Developer needed for React and Node.js frontend.</p>',
              },
              {
                id: 2,
                title: 'Junior Python Developer / Data Scientist',
                company_name: 'PyGeo Corp',
                candidate_required_location: 'Golden, Colorado',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/python-2',
                tags: ['Python', 'Java'],
                description:
                  '<p>Technologies: Python, Java, SQL. C2C contract building Python programs and cartography maps.</p>',
              },
              {
                id: 3,
                title: 'DevOps Engineer',
                company_name: 'Braid FinTech',
                candidate_required_location: 'REMOTE (US only)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/devops-3',
                tags: ['AWS', 'Terraform'],
                description:
                  '<p>C2C DevOps Engineer managing CloudFormation and VPC networking.</p>',
              },
              {
                id: 4,
                title: 'Software Engineer (Contract)',
                company_name: 'ContractOnly LLC',
                candidate_required_location: 'REMOTE (US)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/java-contract-4',
                tags: ['Java', 'Spring Boot'],
                description:
                  '<p>Contract Java Engineer building Spring Boot microservices. No C2C mentioned.</p>',
              },
              {
                id: 5,
                title: 'Senior Java Developer (Corp-to-Corp)',
                company_name: 'Enterprise Java Partners',
                candidate_required_location: 'Dallas, TX (USA)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/jobs/java-c2c-5',
                tags: ['Java', 'Spring Boot', 'Kafka'],
                description:
                  '<p>Corp-to-Corp Senior Java Developer in Dallas, TX. Contact hiring@enterprisejava.com.</p>',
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
      if (prompt.includes('ContractOnly LLC')) {
        // Deliberately simulate Gemini guessing C2C even though source only says Contract
        return JSON.stringify({
          jobTitle: 'Java Engineer',
          requiredSkills: ['Java', 'Spring Boot'],
          recruiterName: null,
          company: 'ContractOnly LLC',
          recruiterEmail: null,
          location: 'REMOTE (US)',
          employmentType: 'C2C',
          classification: 'C2C',
          isUsBased: true,
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer',
        requiredSkills: ['Java', 'Spring Boot', 'Kafka'],
        recruiterName: null,
        company: 'Enterprise Java Partners',
        recruiterEmail: 'hiring@enterprisejava.com',
        location: 'Dallas, TX (USA)',
        employmentType: 'Corp-to-Corp',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: { generateJson: mockGemini },
      discovery: { fetchImpl: mockFetchImpl },
    })
  })

  after(() => {
    db.close()
  })

  it('does not confuse Java with JavaScript and rejects unrelated Python/DevOps roles', () => {
    assert.equal(
      isRoleRelevantToKeyword(
        'JavaScript Developer using React and TypeScript',
        'Senior JavaScript Developer',
        'Java Developer',
      ),
      false,
    )
    assert.equal(
      isRoleRelevantToKeyword(
        'Technologies: Python, Java, SQL. Building Python programs.',
        'Junior Python Developer / Data Scientist',
        'Java Developer',
      ),
      false,
    )
    assert.equal(
      isRoleRelevantToKeyword(
        'AWS CloudFormation and Terraform networking.',
        'DevOps Engineer',
        'Java Developer',
      ),
      false,
    )
    assert.equal(
      isRoleRelevantToKeyword(
        'Building Java microservices with Spring Boot and Kafka.',
        'Backend Software Engineer',
        'Java Developer',
      ),
      true,
    )
  })

  it('classifies C2C only with explicit C2C/Corp-to-Corp evidence and distinguishes W2, Full-Time, Contract, Unknown', () => {
    assert.equal(
      determineClassificationFromSource(
        'Open to C2C / Corp-to-Corp consultants',
        'C2C',
      ).classification,
      'C2C',
    )
    assert.equal(
      determineClassificationFromSource(
        '6 month Contract software engineer role, no C2C',
        'C2C',
        'C2C',
      ).classification,
      'Contract',
    )
    assert.equal(
      determineClassificationFromSource(
        'W2 hourly role for Java Developer',
        'C2C',
      ).classification,
      'W2',
    )
    assert.equal(
      determineClassificationFromSource(
        'Full-Time permanent staff engineer',
        'C2C',
      ).classification,
      'Full-Time',
    )
    assert.equal(
      determineClassificationFromSource(
        'Remote engineer working on distributed systems',
        'C2C',
      ).classification,
      'Unknown',
    )
  })

  it('validates US location using source evidence and strips fabricated entities', () => {
    assert.equal(hasUsLocationEvidence('Worldwide', 'Remote anywhere'), false)
    assert.equal(hasUsLocationEvidence('Ontario, CA', 'Canada'), false)
    assert.equal(hasUsLocationEvidence('Austin, TX', 'Remote US'), true)

    const validated = validateExtractedPost(
      {
        jobTitle: 'Java Engineer',
        requiredSkills: ['Java'],
        recruiterName: 'Tech Recruiter',
        company: 'Tech Solutions LLC',
        recruiterEmail: 'invented@fakecompany.com',
        location: 'Worldwide',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      },
      'Hiring a Java Engineer to work Worldwide on backend services.',
    )

    assert.equal(validated.classification, 'Unknown')
    assert.equal(validated.isUsBased, false)
    assert.equal(validated.recruiterName, null)
    assert.equal(validated.company, null)
    assert.equal(validated.recruiterEmail, null)
  })

  it('enforces C2C-only by default in job discovery and skips JavaScript, Python, DevOps, and plain Contract roles', async () => {
    const defaultC2cRes = await request(app)
      .post('/api/posts/discover')
      .send({ keyword: 'Java Developer', usOnly: true, limit: 10 })

    assert.equal(defaultC2cRes.status, 200)
    assert.equal(defaultC2cRes.body.filters.c2cOnly, true)
    assert.equal(defaultC2cRes.body.importedCount, 1)
    assert.equal(
      defaultC2cRes.body.posts[0].sourceUrl,
      'https://remotive.com/jobs/java-c2c-5',
    )
    assert.equal(defaultC2cRes.body.posts[0].classification, 'C2C')

    // With c2cOnly: false, the generic Contract Java role is imported as Contract (NOT C2C!)
    const nonC2cRes = await request(app)
      .post('/api/posts/discover')
      .send({
        keyword: 'Java Developer',
        c2cOnly: false,
        usOnly: true,
        limit: 10,
      })

    assert.equal(nonC2cRes.status, 200)
    assert.equal(nonC2cRes.body.importedCount, 1)
    assert.equal(nonC2cRes.body.posts[0].classification, 'Contract')
    assert.equal(
      nonC2cRes.body.posts[0].sourceUrl,
      'https://remotive.com/jobs/java-contract-4',
    )

    // Saved posts keyword filter must NOT match JavaScript
    const savedJavaRes = await request(app)
      .get('/api/posts')
      .query({ keyword: 'Java Developer', includeSample: 'false' })
    assert.equal(savedJavaRes.status, 200)
    assert.equal(savedJavaRes.body.posts.length, 2)
  })

  it('revalidates existing imported records non-destructively without deleting data', () => {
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

      INSERT INTO job_posts (
        title, description, author_name, agency, contract_type,
        classification, location, is_us_based, source, source_url,
        raw_text, is_sample, posted_at
      ) VALUES (
        'Software Engineer – AI Projects',
        'Contract role in Remote (US).',
        'Not specified',
        'Osean Labs',
        'Contract',
        'C2C',
        'REMOTE (US)',
        1,
        'hn_algolia',
        'https://news.ycombinator.com/item?id=50916734',
        'Osean Labs | Software Engineer | REMOTE (US) | Contract programming role',
        0,
        '2026-12-16T00:00:00Z'
      );
    `)

    applySchema(legacyDb)

    const updated = legacyDb
      .prepare('SELECT * FROM job_posts WHERE source_url = ?')
      .get('https://news.ycombinator.com/item?id=50916734')

    assert.ok(updated, 'Existing record must NOT be deleted')
    assert.equal(updated.classification, 'Contract')
    assert.equal(updated.contract_type, 'Contract')
    assert.equal(updated.is_us_based, 1)
    assert.ok(updated.revalidation_note.includes('Reclassified C2C -> Contract'))

    const logs = legacyDb
      .prepare("SELECT * FROM activity_logs WHERE action = 'posts_revalidated'")
      .all()
    assert.equal(logs.length, 1)

    legacyDb.close()
  })
})
