import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'

describe('AI Email Draft Generation Module', () => {
  let db
  let app
  let eligibleRecruiterId
  let nonDeliverableRecruiterId
  let testDataRecruiterId
  let livePostId
  let testDataPostId

  before(async () => {
    db = initDatabase(':memory:')
    app = createApp(db, {
      gemini: {
        generateJson: async ({ prompt, model }) => {
          assert.equal(model, 'gemini-3.5-flash-lite')

          if (prompt.includes('Generate a personalized email subject')) {
            assert.ok(prompt.includes('NEVER invent candidate years'))
            const isRegen = prompt.includes('fresh phrasing variation')
            return JSON.stringify({
              subject: isRegen
                ? 'C2C Collaboration: Senior Java Developer Role at CloudBridge'
                : 'Re: Senior Java Developer (C2C) — CloudBridge',
              body: isRegen
                ? 'Hi Maya,\n\nSharing an updated note regarding your Senior Java Developer C2C opening...\n\nBest,\n[Your Name / Consulting Corp]'
                : 'Hi Maya,\n\nI saw your Senior Java Developer C2C requirement (Java, Spring Boot, AWS) in Austin, TX.\n\nBest regards,\n[Your Name / Consulting Corp]',
            })
          }

          return JSON.stringify({
            jobTitle: 'Senior Java Developer',
            requiredSkills: ['Java', 'Spring Boot', 'AWS'],
            recruiterName: 'Maya Lin',
            company: 'CloudBridge Staffing',
            recruiterEmail: 'maya.lin@cloudbridge.com',
            location: 'Austin, TX',
            employmentType: 'C2C',
            classification: 'C2C',
            isUsBased: true,
          })
        },
      },
    })

    // Seed an eligible deliverable recruiter + live post
    const postRes = await request(app)
      .post('/api/posts/import')
      .send({
        postText:
          'Senior Java Developer C2C in Austin, TX (Java, Spring Boot, AWS). Contact Maya Lin at CloudBridge Staffing via maya.lin@cloudbridge.com.',
      })
    assert.equal(postRes.status, 201)
    livePostId = postRes.body.post.id

    const statusRes = await request(app).get('/api/outreach/status')
    eligibleRecruiterId = statusRes.body.eligibleRecruiters[0].id

    // Seed a non-deliverable reserved-domain recruiter
    const reservedRes = await request(app).post('/api/recruiters').send({
      name: 'Reserved Lead',
      role: 'C2C Recruiter',
      company: 'Example Co',
      email: 'lead@example.com',
      location: 'Austin, TX',
      isUsBased: true,
    })
    nonDeliverableRecruiterId = reservedRes.body.recruiter.id

    // Seed a TEST DATA post + associated Test Data recruiter
    const testPostRes = await request(app)
      .post('/api/posts')
      .send({
        title: 'TEST DATA - Java Developer',
        description: 'TEST DATA post',
        authorName: 'John Smith',
        agency: 'ABC Tech',
        contractType: 'C2C',
        keywords: ['Java', 'C2C'],
        location: 'Austin, TX',
        isUsBased: true,
        isTestData: true,
      })
    testDataPostId = testPostRes.body.post.id

    const testRecRes = await request(app).post('/api/recruiters').send({
      name: 'TEST DATA John Smith',
      role: 'C2C Recruiter',
      company: 'ABC Tech',
      email: 'john@abctech.com',
      location: 'Austin, TX',
      isUsBased: true,
    })
    testDataRecruiterId = testRecRes.body.recruiter.id
  })

  after(() => {
    db.close()
  })

  it('validates draft generation and save payloads', async () => {
    const badGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({ recruiterId: 'abc', jobPostId: 0 })
    assert.equal(badGen.status, 400)

    // Generating without a candidateId or verified candidateNote must fail with 400
    const missingCandGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({ recruiterId: eligibleRecruiterId, jobPostId: livePostId })
    assert.equal(missingCandGen.status, 400)

    const badSave = await request(app).post('/api/outreach/drafts').send({
      recruiterId: eligibleRecruiterId,
      jobPostId: livePostId,
      subject: '',
      body: '',
    })
    assert.equal(badSave.status, 400)
  })

  it('blocks draft generation and saving for test data, sample leads, and non-deliverable emails', async () => {
    // Sample lead (id 1 from seed)
    const sampleGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: 1,
        jobPostId: livePostId,
        candidateNote: 'Java C2C candidate available.',
      })
    assert.equal(sampleGen.status, 403)

    // Non-deliverable reserved-domain recruiter
    const reservedGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: nonDeliverableRecruiterId,
        jobPostId: livePostId,
        candidateNote: 'Java C2C candidate available.',
      })
    assert.equal(reservedGen.status, 403)

    // Test Data recruiter
    const testRecGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: testDataRecruiterId,
        jobPostId: livePostId,
        candidateNote: 'Java C2C candidate available.',
      })
    assert.equal(testRecGen.status, 403)

    // Test Data job post
    const testPostGen = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId: testDataPostId,
        candidateNote: 'Java C2C candidate available.',
      })
    assert.equal(testPostGen.status, 403)

    // Saving draft to blocked recruiter must also be rejected (403)
    const blockedSave = await request(app).post('/api/outreach/drafts').send({
      recruiterId: nonDeliverableRecruiterId,
      jobPostId: livePostId,
      subject: 'Blocked Subject',
      body: 'Blocked Body',
    })
    assert.equal(blockedSave.status, 403)
  })

  it('generates, regenerates, saves, updates, approves, and deletes drafts while dynamically updating Pending Emails and Activity Logs', async () => {
    // Initial Pending Emails = 0
    const statsBefore = await request(app).get('/api/dashboard/stats')
    assert.equal(statsBefore.body.pendingEmails, 0)
    assert.equal(statsBefore.body.emailsSent, 0)

    // 1. Generate AI draft
    const genRes = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId: livePostId,
        candidateNote: 'Available immediately on C2C with Java & AWS.',
      })
    assert.equal(genRes.status, 200)
    assert.equal(genRes.body.draft.aiGenerated, true)
    assert.equal(genRes.body.draft.aiModel, 'gemini-3.5-flash-lite')
    assert.equal(genRes.body.draft.sendingEnabled, false)
    assert.ok(genRes.body.draft.subject.includes('Senior Java Developer'))

    // 2. Regenerate variation
    const regenRes = await request(app)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId: livePostId,
        candidateNote: 'Available immediately on C2C with Java & AWS.',
        regenerate: true,
      })
    assert.equal(regenRes.status, 200)
    assert.notEqual(regenRes.body.draft.subject, genRes.body.draft.subject)

    // 3. Save draft in SQLite
    const saveRes = await request(app).post('/api/outreach/drafts').send({
      recruiterId: eligibleRecruiterId,
      jobPostId: livePostId,
      candidateNote: 'Available immediately on C2C with Java & AWS.',
      subject: regenRes.body.draft.subject,
      body: regenRes.body.draft.body,
      aiGenerated: true,
      aiModel: regenRes.body.draft.aiModel,
    })
    assert.equal(saveRes.status, 201)
    assert.equal(saveRes.body.draft.status, 'pending')
    assert.equal(saveRes.body.draft.reviewStatus, 'pending_review')

    // Pending Emails incremented dynamically; Emails Sent stays 0
    const statsAfterSave = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterSave.body.pendingEmails, 1)
    assert.equal(statsAfterSave.body.emailsSent, 0)

    // 4. Edit / Update draft
    const draftId = saveRes.body.draft.id
    const updateRes = await request(app)
      .patch(`/api/outreach/drafts/${draftId}`)
      .send({
        subject: 'Edited C2C Subject: Senior Java Developer',
        body: 'Edited body ready for manual review.',
      })
    assert.equal(updateRes.status, 200)
    assert.equal(
      updateRes.body.draft.subject,
      'Edited C2C Subject: Senior Java Developer',
    )
    assert.equal(updateRes.body.draft.reviewStatus, 'pending_review')

    // 5. Manual Approve draft (sending stays disabled)
    const approveRes = await request(app).patch(
      `/api/outreach/drafts/${draftId}/approve`,
    )
    assert.equal(approveRes.status, 200)
    assert.equal(approveRes.body.draft.reviewStatus, 'approved')
    assert.equal(approveRes.body.sendingEnabled, false)

    // 6. List drafts
    const listRes = await request(app).get('/api/outreach/drafts')
    assert.equal(listRes.status, 200)
    assert.equal(listRes.body.drafts.length, 1)
    assert.equal(listRes.body.sendingEnabled, false)

    // 7. Delete draft updates Pending Emails back to 0
    const delRes = await request(app).delete(`/api/outreach/drafts/${draftId}`)
    assert.equal(delRes.status, 200)

    const statsAfterDelete = await request(app).get('/api/dashboard/stats')
    assert.equal(statsAfterDelete.body.pendingEmails, 0)

    // Activity logs recorded every step
    const logsRes = await request(app).get('/api/activity-logs')
    const actions = logsRes.body.logs.map((l) => l.action)
    assert.ok(actions.includes('draft_generated'))
    assert.ok(actions.includes('draft_regenerated'))
    assert.ok(actions.includes('draft_saved'))
    assert.ok(actions.includes('draft_updated'))
    assert.ok(actions.includes('draft_approved'))
    assert.ok(actions.includes('draft_deleted'))
    assert.ok(actions.includes('outreach_blocked'))
  })

  it('replaces missing recruiter-name placeholders with Hi Hiring Team and supports manual draft rejection', async () => {
    // Recruiter whose name is 'Not specified' (imported without a person name)
    const unnamedRecRes = await request(app).post('/api/recruiters').send({
      name: 'Not specified',
      role: 'C2C Recruiter',
      company: 'CloudStack Staffing',
      email: 'talent@cloudstackstaffing.com',
      location: 'Austin, TX',
      isUsBased: true,
    })
    assert.equal(unnamedRecRes.status, 201)
    const unnamedRecId = unnamedRecRes.body.recruiter.id

    // Seed a CloudStack Staffing job post associated with talent@cloudstackstaffing.com
    const cloudStackPostRes = await request(app).post('/api/posts').send({
      title: 'Senior Java Architect (C2C)',
      description: 'C2C role at CloudStack Staffing in Austin, TX.',
      authorName: 'Not specified',
      agency: 'CloudStack Staffing',
      contractType: 'C2C',
      keywords: ['Java', 'C2C'],
      location: 'Austin, TX',
      isUsBased: true,
      recruiterEmail: 'talent@cloudstackstaffing.com',
    })
    assert.equal(cloudStackPostRes.status, 201)
    const cloudStackPostId = cloudStackPostRes.body.post.id

    const placeholderApp = createApp(db, {
      gemini: {
        generateJson: async () =>
          JSON.stringify({
            subject: 'C2C Introduction — Senior Java Developer',
            body: 'Hi [Recruiter Name],\n\nSharing candidate availability for your C2C opening.\n\nBest regards,',
          }),
      },
    })

    // Mismatched recruiter-to-job pairing must fail with 400
    const mismatchRes = await request(placeholderApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: unnamedRecId,
        jobPostId: livePostId,
        candidateNote: 'Senior Java Architect with Spring Boot & AWS.',
      })
    assert.equal(mismatchRes.status, 400)

    const genRes = await request(placeholderApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: unnamedRecId,
        jobPostId: cloudStackPostId,
        candidateNote: 'Senior Java Architect with Spring Boot & AWS.',
      })
    assert.equal(genRes.status, 200)
    assert.ok(genRes.body.draft.body.startsWith('Hi Hiring Team,'))
    assert.ok(!genRes.body.draft.body.includes('[Recruiter Name]'))

    const saveRes = await request(placeholderApp)
      .post('/api/outreach/drafts')
      .send({
        recruiterId: unnamedRecId,
        jobPostId: cloudStackPostId,
        candidateNote: 'Senior Java Architect with Spring Boot & AWS.',
        subject: genRes.body.draft.subject,
        body: genRes.body.draft.body,
        aiGenerated: true,
        aiModel: genRes.body.draft.aiModel,
      })
    assert.equal(saveRes.status, 201)
    const draftId = saveRes.body.draft.id

    // Retrying saveDraft with identical payload prevents duplicate pending drafts
    const dupSaveRes = await request(placeholderApp)
      .post('/api/outreach/drafts')
      .send({
        recruiterId: unnamedRecId,
        jobPostId: cloudStackPostId,
        candidateNote: 'Senior Java Architect with Spring Boot & AWS.',
        subject: genRes.body.draft.subject,
        body: genRes.body.draft.body,
        aiGenerated: true,
        aiModel: genRes.body.draft.aiModel,
      })
    assert.equal(dupSaveRes.body.draft.id, draftId)
    assert.equal(dupSaveRes.body.draft.duplicatePrevented, true)

    const statsBeforeReject = await request(placeholderApp).get(
      '/api/dashboard/stats',
    )
    assert.equal(statsBeforeReject.body.pendingEmails, 1)

    const rejectRes = await request(placeholderApp)
      .patch(`/api/outreach/drafts/${draftId}/reject`)
      .send({ reason: 'Role filled by vendor' })
    assert.equal(rejectRes.status, 200)
    assert.equal(rejectRes.body.draft.reviewStatus, 'rejected')
    assert.equal(rejectRes.body.sendingEnabled, false)

    const statsAfterReject = await request(placeholderApp).get(
      '/api/dashboard/stats',
    )
    assert.equal(statsAfterReject.body.pendingEmails, 0)
    assert.equal(statsAfterReject.body.emailsSent, 0)

    const logsRes = await request(placeholderApp).get('/api/activity-logs')
    assert.ok(logsRes.body.logs.some((l) => l.action === 'draft_rejected'))
  })

  it('returns 503 when GEMINI_API_KEY is missing during draft generation', async () => {
    const noKeyApp = createApp(db, {
      gemini: {
        config: { geminiApiKey: '', geminiModel: 'gemini-3.5-flash-lite' },
      },
    })

    const res = await request(noKeyApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: eligibleRecruiterId,
        jobPostId: livePostId,
        candidateNote: 'Java C2C candidate available.',
      })
    assert.equal(res.status, 503)
  })

  it('prevents C2C framing on Full-Time/W2 jobs and blocks saving or approving drafts with fabricated qualifications or unresolved placeholders', async () => {
    // 1. Seed a Full-Time W2 Java post (NOT C2C) + candidate lacking Kubernetes & 10 years
    const ftPostRes = await request(app).post('/api/posts').send({
      title: 'Full-Time Java Developer (W2)',
      description:
        'Full-Time W2 Java role in Dallas, TX. Skills: Java, Kubernetes. Requires 10 years of experience. Contact w2@directhirecorp.com.',
      authorName: 'Jordan Lee',
      agency: 'DirectHire Corp',
      contractType: 'Full-Time',
      keywords: ['Java', 'Kubernetes', 'Full-Time'],
      location: 'Dallas, TX',
      isUsBased: true,
      recruiterEmail: 'w2@directhirecorp.com',
    })
    assert.equal(ftPostRes.status, 201)
    const ftPostId = ftPostRes.body.post.id
    // Ensure required_skills includes Kubernetes for strict skill fabrication test
    db.prepare('UPDATE job_posts SET required_skills = ? WHERE id = ?').run(
      JSON.stringify(['Java', 'Kubernetes']),
      ftPostId,
    )

    const ftRecRes = await request(app).post('/api/recruiters').send({
      name: 'Jordan Lee',
      role: 'Talent Partner',
      company: 'DirectHire Corp',
      email: 'w2@directhirecorp.com',
      location: 'Dallas, TX',
      isUsBased: true,
    })
    assert.equal(ftRecRes.status, 201)
    const ftRecId = ftRecRes.body.recruiter.id

    const candRes = await request(app).post('/api/candidates').send({
      name: 'Kiran Rao',
      email: 'kiran.rao@devmail.com',
      location: 'Dallas, TX',
      experience: '4 years',
      skills: ['Java'],
      targetRoles: ['Java Developer'],
      workAuthorization: 'H1B',
    })
    assert.equal(candRes.status, 201)
    const candId = candRes.body.candidate.id

    // A: Reject C2C framing when job does not explicitly confirm C2C
    const badC2cSave = await request(app).post('/api/outreach/drafts').send({
      recruiterId: ftRecId,
      jobPostId: ftPostId,
      candidateId: candId,
      subject: 'C2C Submittal: Kiran Rao',
      body: 'Hi Jordan,\n\nSharing Kiran Rao on a C2C / Corp-to-Corp basis for your Full-Time opening.\n\nBest regards,',
    })
    assert.equal(badC2cSave.status, 400)

    // B: Reject saving draft containing unresolved placeholder
    const badPlaceholderSave = await request(app)
      .post('/api/outreach/drafts')
      .send({
        recruiterId: ftRecId,
        jobPostId: ftPostId,
        candidateId: candId,
        subject: 'Submittal: Kiran Rao — Full-Time Java Developer',
        body: 'Hi Jordan,\n\nKiran Rao has [Insert Years] of Java experience.\n\nBest regards,',
      })
    assert.equal(badPlaceholderSave.status, 400)

    // C: Reject fabricated job-only skill (Kubernetes) or fabricated years (10 years) claimed for candidate
    const badSkillSave = await request(app).post('/api/outreach/drafts').send({
      recruiterId: ftRecId,
      jobPostId: ftPostId,
      candidateId: candId,
      subject: 'Submittal: Kiran Rao — Full-Time Java Developer',
      body: 'Hi Jordan,\n\nOur candidate Kiran Rao brings 10 years of experience and strong hands-on expertise in Kubernetes.\n\nBest regards,',
    })
    assert.equal(badSkillSave.status, 400)

    // D: Reject Gemini output that tries to frame Full-Time job as C2C
    const badC2cGenApp = createApp(db, {
      gemini: {
        generateJson: async ({ prompt }) => {
          assert.ok(prompt.includes('Employment Type: Full-Time'))
          assert.ok(prompt.includes('C2C Confirmed: No'))
          return JSON.stringify({
            subject: 'C2C Candidate: Kiran Rao',
            body: 'Hi Jordan,\n\nAvailable on C2C for your Full-Time Java Developer role.\n\nBest regards,',
          })
        },
      },
    })
    const badC2cGen = await request(badC2cGenApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: ftRecId,
        jobPostId: ftPostId,
        candidateId: candId,
      })
    assert.equal(badC2cGen.status, 400)

    // E: Legitimate Full-Time draft (only verified Java & 4 years) succeeds, saves, and approves
    const goodFtApp = createApp(db, {
      gemini: {
        generateJson: async () =>
          JSON.stringify({
            subject: 'Full-Time Candidate: Kiran Rao — Java Developer',
            body: 'Hi Jordan,\n\nSharing Kiran Rao (4 years of experience in Java, H1B) for your Full-Time Java Developer role.\n\nBest regards,\nRecruiting Team',
          }),
      },
    })
    const goodFtGen = await request(goodFtApp)
      .post('/api/outreach/drafts/generate')
      .send({
        recruiterId: ftRecId,
        jobPostId: ftPostId,
        candidateId: candId,
      })
    assert.equal(goodFtGen.status, 200)
    assert.equal(goodFtGen.body.draft.sendingEnabled, false)

    const goodSave = await request(goodFtApp).post('/api/outreach/drafts').send({
      recruiterId: ftRecId,
      jobPostId: ftPostId,
      candidateId: candId,
      subject: goodFtGen.body.draft.subject,
      body: goodFtGen.body.draft.body,
      aiGenerated: true,
      aiModel: goodFtGen.body.draft.aiModel,
    })
    assert.equal(goodSave.status, 201)

    const approveGood = await request(goodFtApp)
      .patch(`/api/outreach/drafts/${goodSave.body.draft.id}/approve`)
      .send({})
    assert.equal(approveGood.status, 200)
    assert.equal(approveGood.body.draft.reviewStatus, 'approved')
  })
})
