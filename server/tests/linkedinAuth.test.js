import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import request from 'supertest'
import { createApp } from '../app.js'
import { initDatabase } from '../database/index.js'

const TEST_CONFIG = {
  nodeEnv: 'test',
  port: 5000,
  corsOrigin: 'http://localhost:5173',
  frontendUrl: 'http://localhost:5173',
  linkedInClientId: 'test-client-id',
  linkedInClientSecret: 'test-client-secret',
  linkedInRedirectUri: 'http://localhost:5000/api/auth/linkedin/callback',
  sessionSecret: 'test-session-secret-key-for-hmac',
}

function createMockFetch() {
  return async (url, init) => {
    if (url === 'https://www.linkedin.com/oauth/v2/accessToken') {
      assert.equal(init.method, 'POST')
      const params = new URLSearchParams(init.body)
      assert.equal(params.get('grant_type'), 'authorization_code')
      assert.equal(params.get('client_id'), TEST_CONFIG.linkedInClientId)
      assert.equal(params.get('client_secret'), TEST_CONFIG.linkedInClientSecret)
      assert.equal(
        params.get('redirect_uri'),
        TEST_CONFIG.linkedInRedirectUri,
      )
      assert.equal(params.get('code'), 'valid-auth-code')

      return new Response(
        JSON.stringify({
          access_token: 'mock-secret-access-token',
          expires_in: 5184000,
          scope: 'openid profile email',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    if (url === 'https://api.linkedin.com/v2/userinfo') {
      assert.equal(init.headers.Authorization, 'Bearer mock-secret-access-token')
      return new Response(
        JSON.stringify({
          sub: 'linkedin-oidc-sub-123',
          name: 'Alex Morgan',
          email: 'alex.morgan@example.invalid',
          picture: 'https://example.invalid/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    throw new Error(`Unexpected fetch URL in test: ${url}`)
  }
}

describe('LinkedIn OAuth 2.0 (OpenID Connect) Endpoints', () => {
  let db
  let app

  before(() => {
    db = initDatabase(':memory:')
    app = createApp(db, {
      linkedInAuth: {
        config: TEST_CONFIG,
        fetchImpl: createMockFetch(),
      },
    })
  })

  after(() => {
    db.close()
  })

  it('GET /api/auth/linkedin/status returns unauthenticated state initially', async () => {
    const res = await request(app).get('/api/auth/linkedin/status')
    assert.equal(res.status, 200)
    assert.equal(res.body.connected, false)
    assert.equal(res.body.configured, true)
    assert.deepEqual(res.body.scopes, ['openid', 'profile', 'email'])
    assert.equal(
      res.body.redirectUri,
      'http://localhost:5000/api/auth/linkedin/callback',
    )
    assert.equal(res.body.user, null)
  })

  it('returns 503 when OAuth credentials are missing in JSON mode', async () => {
    const unconfiguredApp = createApp(db, {
      linkedInAuth: {
        config: {
          ...TEST_CONFIG,
          linkedInClientId: '',
          linkedInClientSecret: '',
        },
      },
    })

    const res = await request(unconfiguredApp)
      .get('/api/auth/linkedin/login')
      .set('Accept', 'application/json')

    assert.equal(res.status, 503)
  })

  it('completes login -> state validation -> callback -> status -> disconnect flow securely', async () => {
    const agent = request.agent(app)

    const loginRes = await agent.get('/api/auth/linkedin/login')
    assert.equal(loginRes.status, 302)

    const authLocation = new URL(loginRes.headers.location)
    assert.equal(
      `${authLocation.origin}${authLocation.pathname}`,
      'https://www.linkedin.com/oauth/v2/authorization',
    )
    assert.equal(authLocation.searchParams.get('response_type'), 'code')
    assert.equal(
      authLocation.searchParams.get('client_id'),
      TEST_CONFIG.linkedInClientId,
    )
    assert.equal(
      authLocation.searchParams.get('redirect_uri'),
      'http://localhost:5000/api/auth/linkedin/callback',
    )
    assert.equal(
      authLocation.searchParams.get('scope'),
      'openid profile email',
    )
    const state = authLocation.searchParams.get('state')
    assert.ok(state && state.length >= 32)

    const setCookies = loginRes.headers['set-cookie'] || []
    assert.ok(
      setCookies.some(
        (c) =>
          c.includes('recruiter_ai_oauth_state=') &&
          c.includes('HttpOnly') &&
          c.includes('SameSite=Lax'),
      ),
    )

    // Tampered state (using a separate request so the valid agent cookie jar remains intact)
    const badStateRes = await request(app)
      .get('/api/auth/linkedin/callback')
      .set('Accept', 'application/json')
      .set('Cookie', setCookies)
      .query({ code: 'valid-auth-code', state: 'tampered-state' })
    assert.equal(badStateRes.status, 400)

    // Valid state + code completes OpenID Connect exchange
    const callbackRes = await agent
      .get('/api/auth/linkedin/callback')
      .query({ code: 'valid-auth-code', state })

    assert.equal(callbackRes.status, 302)
    assert.equal(
      callbackRes.headers.location,
      'http://localhost:5173/linkedin?oauth=connected',
    )

    const sessionCookies = callbackRes.headers['set-cookie'] || []
    assert.ok(
      sessionCookies.some(
        (c) =>
          c.includes('recruiter_ai_session=') &&
          c.includes('HttpOnly') &&
          c.includes('SameSite=Lax'),
      ),
    )

    // Replaying the same OAuth state must fail
    const replayRes = await agent
      .get('/api/auth/linkedin/callback')
      .set('Accept', 'application/json')
      .query({ code: 'valid-auth-code', state })
    assert.equal(replayRes.status, 400)

    // Status exposes profile info but NEVER exposes tokens or secrets
    const statusRes = await agent.get('/api/auth/linkedin/status')
    assert.equal(statusRes.status, 200)
    assert.equal(statusRes.body.connected, true)
    assert.equal(statusRes.body.user.name, 'Alex Morgan')
    assert.equal(statusRes.body.user.email, 'alex.morgan@example.invalid')
    assert.equal(
      statusRes.body.user.picture,
      'https://example.invalid/avatar.png',
    )
    assert.equal(statusRes.body.accessToken, undefined)
    assert.equal(statusRes.body.clientSecret, undefined)
    assert.equal(
      JSON.stringify(statusRes.body).includes('mock-secret-access-token'),
      false,
    )
    assert.equal(
      JSON.stringify(statusRes.body).includes(TEST_CONFIG.linkedInClientSecret),
      false,
    )

    // Disconnect wipes stored token & session
    const disconnectRes = await agent.post('/api/auth/linkedin/disconnect')
    assert.equal(disconnectRes.status, 200)
    assert.equal(disconnectRes.body.connected, false)
    assert.equal(disconnectRes.body.disconnected, true)

    const afterDisconnectStatus = await agent.get('/api/auth/linkedin/status')
    assert.equal(afterDisconnectStatus.status, 200)
    assert.equal(afterDisconnectStatus.body.connected, false)
    assert.equal(afterDisconnectStatus.body.user, null)

    const dbConn = db
      .prepare(
        'SELECT is_active, access_token FROM linkedin_connections WHERE linkedin_sub = ?',
      )
      .get('linkedin-oidc-sub-123')
    assert.equal(dbConn.is_active, 0)
    assert.equal(dbConn.access_token, '')
  })
})
