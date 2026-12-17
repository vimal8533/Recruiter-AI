import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import request from 'supertest'
import { createServer as createViteServer } from 'vite'
import {
  getRecruiterClassificationBadge,
  getRecruiterOutreachBadge,
} from '../../src/utils/recruiterDisplay.js'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'

describe('Recruiter Leads UI Outreach & Classification Regression', () => {
  let db
  let app
  let vite
  let RecruiterLeadsTable

  before(async () => {
    db = initDatabase(':memory:')
    app = createApp(db, {
      gemini: {
        generateJson: async () =>
          JSON.stringify({
            jobTitle: 'Senior Java Developer',
            requiredSkills: ['Java', 'Spring Boot'],
            recruiterName: 'John Smith',
            company: 'ABC Technologies',
            recruiterEmail: 'recruiter@example.com',
            location: 'Austin, TX',
            employmentType: 'C2C',
            classification: 'C2C',
            isUsBased: true,
          }),
      },
    })

    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    })
    const mod = await vite.ssrLoadModule(
      '/src/components/recruiters/RecruiterLeadsTable.jsx',
    )
    RecruiterLeadsTable = mod.default
  })

  after(async () => {
    await vite.close()
    db.close()
  })

  it('fails closed to Blocked unless backend explicitly marks lead outreachEligible', () => {
    assert.equal(
      getRecruiterOutreachBadge({
        name: 'Stale Response',
        status: 'Test Data',
        isSample: false,
      }).label,
      'Blocked',
    )

    assert.equal(
      getRecruiterOutreachBadge({
        name: 'Sample Lead',
        status: 'Sample Lead',
        isSample: true,
        outreachEligible: false,
        outreachBlocked: true,
        emailDeliverable: false,
      }).label,
      'Blocked',
    )

    assert.equal(
      getRecruiterOutreachBadge({
        name: 'Reserved Domain',
        status: 'Non-Deliverable',
        isSample: false,
        isTestData: false,
        emailDeliverable: false,
        outreachBlocked: true,
        outreachEligible: false,
      }).label,
      'Blocked',
    )

    assert.equal(
      getRecruiterOutreachBadge({
        name: 'Jane Doe',
        status: 'New',
        isSample: false,
        isTestData: false,
        emailDeliverable: true,
        outreachBlocked: false,
        outreachEligible: true,
      }).label,
      'Eligible',
    )
  })

  it('renders Blocked for all test data, sample leads, and non-deliverable emails from backend API', async () => {
    // 1. Import TEST DATA John Smith post
    await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'TEST DATA - Urgent Hiring: Senior Java Developer C2C Austin, TX. Recruiter: John Smith, Company: ABC Technologies, Email: recruiter@example.com',
      })

    // 2. Add a non-deliverable reserved-domain recruiter
    await request(app).post('/api/recruiters').send({
      name: 'Reserved Tester',
      role: 'C2C Recruiter',
      company: 'QA Staffing',
      email: 'qa@example.net',
      location: 'Remote US',
      isUsBased: true,
    })

    // Query backend API as the frontend does
    const res = await request(app).get('/api/recruiters')
    assert.equal(res.status, 200)
    assert.ok(res.body.recruiters.length >= 7)

    // All seeded sample leads, TEST DATA John Smith, and reserved-domain leads must have outreachEligible: false
    for (const lead of res.body.recruiters) {
      assert.equal(lead.outreachEligible, false)
      assert.equal(lead.outreachBlocked, true)
      assert.equal(getRecruiterOutreachBadge(lead).label, 'Blocked')
    }

    // Render actual RecruiterLeadsTable component with backend rows
    const htmlBlockedOnly = renderToStaticMarkup(
      React.createElement(RecruiterLeadsTable, {
        recruiters: res.body.recruiters,
        showDemo: true,
      }),
    )

    assert.ok(htmlBlockedOnly.includes('John Smith'))
    assert.ok(htmlBlockedOnly.includes('Test Data'))
    assert.ok(htmlBlockedOnly.includes('Sample Lead'))
    assert.ok(htmlBlockedOnly.includes('Non-Deliverable'))
    assert.ok(htmlBlockedOnly.includes('Blocked'))
    assert.equal(
      htmlBlockedOnly.includes('Eligible'),
      false,
      'No sample, test data, or non-deliverable row may render Eligible',
    )

    // 3. Add a genuine deliverable corporate lead and verify ONLY that row renders Eligible
    const genuineRes = await request(app).post('/api/recruiters').send({
      name: 'Jane Corporate',
      role: 'Technical Recruiter',
      company: 'Real Staffing Inc',
      email: 'jane@realstaffing.com',
      location: 'Austin, TX',
      isUsBased: true,
    })
    assert.equal(genuineRes.status, 201)
    assert.equal(genuineRes.body.recruiter.outreachEligible, true)
    assert.equal(genuineRes.body.recruiter.outreachBlocked, false)
    assert.equal(
      getRecruiterClassificationBadge(genuineRes.body.recruiter).label,
      'Live Lead',
    )

    const withGenuineRes = await request(app).get('/api/recruiters')
    const htmlWithGenuine = renderToStaticMarkup(
      React.createElement(RecruiterLeadsTable, {
        recruiters: withGenuineRes.body.recruiters,
        showDemo: true,
      }),
    )

    const eligibleMatches = htmlWithGenuine.match(/>Eligible</g) || []
    assert.equal(eligibleMatches.length, 1)
  })
})
