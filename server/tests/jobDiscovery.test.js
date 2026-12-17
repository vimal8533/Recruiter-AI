import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'
import {
  DISCOVERY_KEYWORDS,
  looksUsBased,
  stripHtml,
} from '../services/jobDiscoveryService.js'

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
}

describe('Phase 5: Real C2C Job Discovery (Permitted Public Sources)', () => {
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
                id: 101,
                title: 'Senior Java Developer (C2C Contract)',
                company_name: 'CloudScale Systems',
                candidate_required_location: 'Austin, TX (USA)',
                publication_date: hoursAgoIso(3),
                url: 'https://remotive.com/remote-jobs/software-dev/java-c2c-101',
                tags: ['Java', 'Spring Boot', 'AWS'],
                description:
                  '<p>Urgent C2C Java Developer role in Austin, TX. Contact Sarah Jenkins at recruiting@cloudscalesystems.com.</p>',
              },
              {
                id: 102,
                title: 'Java Developer (Europe Only)',
                company_name: 'EuroTech GmbH',
                candidate_required_location: 'Berlin, Germany (Europe Only)',
                publication_date: hoursAgoIso(2),
                url: 'https://remotive.com/remote-jobs/software-dev/java-eu-102',
                tags: ['Java'],
                description: '<p>Berlin only Java Developer.</p>',
              },
              {
                id: 103,
                title: 'Old Java Developer Post',
                company_name: 'LegacyUS Corp',
                candidate_required_location: 'Remote US',
                publication_date: hoursAgoIso(72),
                url: 'https://remotive.com/remote-jobs/software-dev/java-old-103',
                tags: ['Java'],
                description: '<p>Posted 3 days ago in USA.</p>',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.startsWith('https://jobicy.com/api/v2/remote-jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                jobTitle: 'Bench Sales & Hotlist Coordinator',
                companyName: 'Apex US Staffing',
                jobGeo: 'USA',
                pubDate: hoursAgoIso(5),
                url: 'https://jobicy.com/jobs/bench-sales-hotlist-201',
                jobIndustry: ['Bench Sales', 'Hotlist'],
                jobDescription:
                  '<p>Managing US IT Bench Sales and C2C Hotlist placements.</p>',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      if (url.startsWith('https://www.arbeitnow.com/api/job-board-api')) {
        // Simulate one failing partial source to verify graceful degradation
        return new Response('Upstream error', { status: 503 })
      }

      if (url.startsWith('https://hn.algolia.com/api/v1/search_by_date')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                objectID: '99001',
                created_at: hoursAgoIso(4),
                comment_text:
                  'Hiring C2C Java Developer in Dallas, TX (Remote US). Spring Boot and AWS required. Contact talent@dallascloud.com.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }

      throw new Error(`Unexpected URL in discovery test: ${url}`)
    }

    const mockGeminiGenerate = async ({ prompt }) => {
      if (prompt.includes('Berlin, Germany')) {
        return JSON.stringify({
          jobTitle: 'Java Developer',
          requiredSkills: ['Java'],
          recruiterName: null,
          company: 'EuroTech GmbH',
          recruiterEmail: null,
          location: 'Berlin, Germany',
          employmentType: 'Full-Time',
          classification: 'Full-Time',
          isUsBased: false,
        })
      }

      if (prompt.includes('Apex US Staffing')) {
        return JSON.stringify({
          jobTitle: 'Bench Sales & Hotlist Coordinator',
          requiredSkills: ['Bench Sales', 'Hotlist', 'C2C'],
          recruiterName: null,
          company: 'Apex US Staffing',
          recruiterEmail: null,
          location: 'USA',
          employmentType: 'Bench Sales',
          classification: 'Bench Sales',
          isUsBased: true,
        })
      }

      if (prompt.includes('talent@dallascloud.com')) {
        return JSON.stringify({
          jobTitle: 'C2C Java Developer',
          requiredSkills: ['Java', 'Spring Boot', 'AWS'],
          recruiterName: null,
          company: null,
          recruiterEmail: 'talent@dallascloud.com',
          location: 'Dallas, TX (Remote US)',
          employmentType: 'C2C',
          classification: 'C2C',
          isUsBased: true,
        })
      }

      return JSON.stringify({
        jobTitle: 'Senior Java Developer (C2C Contract)',
        requiredSkills: ['Java', 'Spring Boot', 'AWS'],
        recruiterName: 'Sarah Jenkins',
        company: 'CloudScale Systems',
        recruiterEmail: 'recruiting@cloudscalesystems.com',
        location: 'Austin, TX (USA)',
        employmentType: 'C2C',
        classification: 'C2C',
        isUsBased: true,
      })
    }

    app = createApp(db, {
      gemini: { generateJson: mockGeminiGenerate },
      discovery: { fetchImpl: mockFetchImpl },
    })
  })

  after(() => {
    db.close()
  })

  it('stripHtml and looksUsBased helpers clean HTML and detect US locations accurately', () => {
    assert.equal(
      stripHtml('<p>Hello &amp; <strong>Java</strong><br/>Austin, TX</p>'),
      'Hello & Java\nAustin, TX',
    )
    assert.equal(looksUsBased('Austin, TX (USA)', ''), true)
    assert.equal(looksUsBased('Berlin, Germany (Europe Only)', ''), false)
  })

  it('GET /api/posts/discovery/sources exposes permitted sources and keeps LinkedIn scraping disabled', async () => {
    const res = await request(app).get('/api/posts/discovery/sources')
    assert.equal(res.status, 200)
    assert.equal(res.body.linkedInScrapingEnabled, false)
    assert.deepEqual(res.body.keywords, DISCOVERY_KEYWORDS)
    assert.ok(res.body.sources.every((s) => !s.url.includes('linkedin.com')))
  })

  it('validates discovery request inputs and missing GEMINI_API_KEY', async () => {
    const badKeyword = await request(app)
      .post('/api/posts/discover')
      .send({ keyword: '' })
    assert.equal(badKeyword.status, 400)

    const badLimit = await request(app)
      .post('/api/posts/discover')
      .send({ keyword: 'Java Developer', limit: 25 })
    assert.equal(badLimit.status, 400)

    const noKeyApp = createApp(db, {
      gemini: {
        config: { geminiApiKey: '', geminiModel: 'gemini-3.5-flash-lite' },
      },
    })
    const noKeyRes = await request(noKeyApp)
      .post('/api/posts/discover')
      .send({ keyword: 'C2C' })
    assert.equal(noKeyRes.status, 503)
  })

  it('discovers US last-24h jobs, extracts with Gemini, deduplicates, and updates Dashboard + Activity Logs', async () => {
    const res = await request(app)
      .post('/api/posts/discover')
      .send({
        keyword: 'Java Developer',
        usOnly: true,
        last24Hours: true,
        limit: 5,
      })

    assert.equal(res.status, 200)
    assert.equal(res.body.importedCount, 2)
    assert.equal(res.body.recruitersCreated, 2)
    assert.equal(res.body.skippedDuplicates, 0)
    assert.ok(res.body.sourceErrors.some((e) => e.source === 'arbeitnow'))
    assert.ok(res.body.posts.every((p) => p.isUsBased === true))
    assert.ok(res.body.posts.every((p) => p.isSample === false))

    // Dashboard metrics updated dynamically
    const statsRes = await request(app).get('/api/dashboard/stats')
    assert.equal(statsRes.body.postsFound, 2)
    assert.equal(statsRes.body.recruitersFound, 2)

    // Re-running same discovery skips duplicates cleanly
    const repeatRes = await request(app)
      .post('/api/posts/discover')
      .send({
        keyword: 'Java Developer',
        usOnly: true,
        last24Hours: true,
        limit: 5,
      })
    assert.equal(repeatRes.status, 200)
    assert.equal(repeatRes.body.importedCount, 0)
    assert.equal(repeatRes.body.skippedDuplicates, 2)

    // Supports Bench Sales & Hotlist discovery without fabricating missing recruiter emails
    const benchRes = await request(app)
      .post('/api/posts/discover')
      .send({
        keyword: 'Bench Sales',
        c2cOnly: false,
        usOnly: true,
        last24Hours: true,
        limit: 5,
      })
    assert.equal(benchRes.status, 200)
    assert.equal(benchRes.body.importedCount, 1)
    assert.equal(benchRes.body.recruitersCreated, 0)
    assert.equal(benchRes.body.posts[0].recruiterEmail, null)

    // Activity logs recorded Discovery runs
    const logsRes = await request(app).get('/api/activity-logs')
    assert.ok(
      logsRes.body.logs.some(
        (l) => l.category === 'Discovery' && l.action === 'jobs_discovered',
      ),
    )
  })

  it('returns 502 when all permitted public sources fail', async () => {
    const failingApp = createApp(db, {
      gemini: { generateJson: async () => '{}' },
      discovery: {
        fetchImpl: async () => {
          throw new Error('Network unreachable')
        },
      },
    })

    const res = await request(failingApp)
      .post('/api/posts/discover')
      .send({ keyword: 'Hotlist' })
    assert.equal(res.status, 502)
  })
})
