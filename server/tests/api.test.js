import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'

const REQUIRED_KEYWORDS = [
  'Java Developer',
  'C2C',
  'Bench',
  'Sales',
  'W2',
  'Full-Time',
  'Hotlist',
]

describe('Recruiter AI Backend REST API', () => {
  let db
  let app

  before(() => {
    db = initDatabase(':memory:')
    app = createApp(db)
  })

  after(() => {
    db.close()
  })

  it('GET /api/health returns database and service status', async () => {
    const res = await request(app).get('/api/health')
    assert.equal(res.status, 200)
    assert.equal(res.body.status, 'ok')
    assert.equal(res.body.database, 'connected')
    assert.equal(res.body.linkedInIntegration, 'oauth2_oidc')
    assert.equal(typeof res.body.linkedInOAuthConfigured, 'boolean')
  })

  it('GET /api/dashboard/stats initializes live metrics to zero and exposes sample counts', async () => {
    const res = await request(app).get('/api/dashboard/stats')
    assert.equal(res.status, 200)
    assert.equal(res.body.postsFound, 0)
    assert.equal(res.body.recruitersFound, 0)
    assert.equal(res.body.emailsSent, 0)
    assert.equal(res.body.pendingEmails, 0)
    assert.ok(res.body.sampleCounts.posts >= 5)
    assert.ok(res.body.sampleCounts.recruiters >= 4)
    assert.deepEqual(res.body.supportedKeywords, REQUIRED_KEYWORDS)
  })

  it('GET /api/search/keywords supports all required C2C and recruiting keywords', async () => {
    const res = await request(app).get('/api/search/keywords')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.keywords, REQUIRED_KEYWORDS)
  })

  it('GET /api/posts returns clearly labelled sample posts and supports every required keyword', async () => {
    for (const kw of REQUIRED_KEYWORDS) {
      const res = await request(app).get('/api/posts').query({ keyword: kw })
      assert.equal(res.status, 200)
      assert.ok(
        res.body.posts.length > 0,
        `Expected sample posts matching keyword "${kw}"`,
      )
      assert.ok(res.body.posts.every((post) => post.isSample === true))
    }
  })

  it('GET /api/posts filters by last24Hours and usOnly accurately', async () => {
    const allRes = await request(app).get('/api/posts')
    const recentRes = await request(app)
      .get('/api/posts')
      .query({ last24Hours: 'true' })
    const usRecentRes = await request(app)
      .get('/api/posts')
      .query({ last24Hours: 'true', usOnly: 'true' })

    assert.equal(recentRes.status, 200)
    assert.equal(usRecentRes.status, 200)
    assert.ok(recentRes.body.posts.length < allRes.body.posts.length)
    assert.ok(usRecentRes.body.posts.length < recentRes.body.posts.length)

    const cutoffMs = Date.now() - 24 * 60 * 60 * 1000
    for (const post of usRecentRes.body.posts) {
      assert.equal(post.isUsBased, true)
      assert.ok(Date.parse(post.postedAt) >= cutoffMs)
    }
  })

  it('GET /api/search searches both posts and recruiters with filters', async () => {
    const res = await request(app)
      .get('/api/search')
      .query({ keyword: 'Java Developer', last24Hours: 'true', usOnly: 'true' })

    assert.equal(res.status, 200)
    assert.ok(res.body.totalPosts > 0)
    assert.ok(res.body.totalRecruiters > 0)
    assert.ok(res.body.posts.every((p) => p.isUsBased === true))
    assert.ok(res.body.recruiters.every((r) => r.isUsBased === true))
  })

  it('POST and DELETE /api/posts updates live dashboard postsFound metric', async () => {
    const createRes = await request(app)
      .post('/api/posts')
      .send({
        title: 'Live Test Java C2C Role',
        description: 'Testing live post creation',
        authorName: 'Test Author',
        agency: 'Test Agency',
        contractType: 'C2C',
        keywords: ['Java Developer', 'C2C'],
        location: 'Remote US',
        isUsBased: true,
      })

    assert.equal(createRes.status, 201)
    assert.equal(createRes.body.post.isSample, false)

    const statsAfterCreate = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterCreate.body.postsFound, 1)

    const deleteRes = await request(app).delete(
      `/api/posts/${createRes.body.post.id}`,
    )
    assert.equal(deleteRes.status, 200)

    const statsAfterDelete = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterDelete.body.postsFound, 0)
  })

  it('POST and DELETE /api/recruiters updates live recruitersFound and enforces unique email', async () => {
    const payload = {
      name: 'Taylor Reed',
      role: 'C2C Recruiter',
      company: 'Horizon Staffing',
      email: 'taylor.reed@horizonstaffing.com',
      location: 'Seattle, WA',
      isUsBased: true,
    }

    const createRes = await request(app).post('/api/recruiters').send(payload)
    assert.equal(createRes.status, 201)
    assert.equal(createRes.body.recruiter.isSample, false)

    const dupRes = await request(app).post('/api/recruiters').send(payload)
    assert.equal(dupRes.status, 409)

    const statsAfterCreate = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterCreate.body.recruitersFound, 1)

    const deleteRes = await request(app).delete(
      `/api/recruiters/${createRes.body.recruiter.id}`,
    )
    assert.equal(deleteRes.status, 200)
  })

  it('validates invalid query params, invalid payloads, and unknown routes', async () => {
    const badFilter = await request(app)
      .get('/api/posts')
      .query({ last24Hours: 'maybe' })
    assert.equal(badFilter.status, 400)

    const badPost = await request(app).post('/api/posts').send({ title: '' })
    assert.equal(badPost.status, 400)
    assert.ok(Array.isArray(badPost.body.error.details))

    const badRecruiter = await request(app).post('/api/recruiters').send({
      name: 'Alex',
      role: 'Recruiter',
      company: 'Co',
      email: 'not-an-email',
      location: 'NY',
    })
    assert.equal(badRecruiter.status, 400)

    const badId = await request(app).get('/api/posts/abc')
    assert.equal(badId.status, 400)

    const missingRoute = await request(app).get('/api/does-not-exist')
    assert.equal(missingRoute.status, 404)
  })
})
