import axios from 'axios'

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD ? '/api' : 'http://localhost:5000/api')

/**
 * Pre-configured Axios client for the Recruiter AI Express + SQLite backend.
 */
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config
    const isTransientGet =
      config &&
      config.method === 'get' &&
      !error.response &&
      (config._retryCount || 0) < 2

    if (isTransientGet) {
      config._retryCount = (config._retryCount || 0) + 1
      await new Promise((resolve) => setTimeout(resolve, 400))
      return api.request(config)
    }

    const serverError = error.response?.data?.error
    const details = Array.isArray(serverError?.details)
      ? ` (${serverError.details.join(' ')})`
      : ''
    let rawMessage =
      (serverError?.message ? `${serverError.message}${details}` : null) ||
      error.message ||
      'Unable to reach backend service.'
    if (
      typeof rawMessage === 'string' &&
      rawMessage.trim().startsWith('{') &&
      rawMessage.includes('"error"')
    ) {
      rawMessage =
        'The AI service is temporarily unavailable. Please try again in a moment.'
    }
    return Promise.reject(new Error(rawMessage))
  },
)

export const SUPPORTED_KEYWORDS = [
  'Java Developer',
  'C2C',
  'Bench',
  'Sales',
  'W2',
  'Full-Time',
  'Hotlist',
]

export const healthService = {
  async check() {
    const { data } = await api.get('/health')
    return data
  },
}

export const dashboardService = {
  getInitialMetrics: () => ({
    postsFound: 0,
    recruitersFound: 0,
    candidatesCount: 0,
    emailsSent: 0,
    pendingEmails: 0,
    emailsFailed: 0,
    emailsReplied: 0,
    emailsFollowedUp: 0,
    followUpsEligible: 0,
    responseRate: 0,
  }),

  async getStats() {
    const { data } = await api.get('/dashboard/stats')
    return data
  },

  getReportUrl() {
    return `${API_BASE_URL}/dashboard/report`
  },
}

export const candidateService = {
  async list(params = {}) {
    const { data } = await api.get('/candidates', { params })
    return data
  },

  async getById(id) {
    const { data } = await api.get(`/candidates/${id}`)
    return data
  },

  async create(formDataOrPayload) {
    const isFormData = formDataOrPayload instanceof FormData
    const { data } = await api.post('/candidates', formDataOrPayload, {
      headers: isFormData ? { 'Content-Type': undefined } : undefined,
      timeout: 30000,
    })
    return data
  },

  async update(id, formDataOrPayload) {
    const isFormData = formDataOrPayload instanceof FormData
    const { data } = await api.put(`/candidates/${id}`, formDataOrPayload, {
      headers: isFormData ? { 'Content-Type': undefined } : undefined,
      timeout: 30000,
    })
    return data
  },

  async remove(id) {
    const { data } = await api.delete(`/candidates/${id}`)
    return data
  },

  getResumeUrl(id) {
    return `${API_BASE_URL}/candidates/${id}/resume`
  },

  async listMatches(id) {
    const candidateId = Number(id)
    if (!Number.isInteger(candidateId) || candidateId <= 0) {
      throw new Error('A valid candidate ID is required.')
    }
    const { data } = await api.get(`/candidates/${candidateId}/matches`)
    return data
  },

  async runMatch(id, payload = {}) {
    const candidateId = Number(id)
    if (!Number.isInteger(candidateId) || candidateId <= 0) {
      throw new Error('A valid candidate ID is required.')
    }
    const requestPayload = {
      candidateId,
      ...(payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {}),
    }
    const { data } = await api.post(
      `/candidates/${candidateId}/match`,
      requestPayload,
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: 90000,
      },
    )
    return data
  },

  async extractResumeAi(id) {
    const candidateId = Number(id)
    if (!Number.isInteger(candidateId) || candidateId <= 0) {
      throw new Error('A valid candidate ID is required.')
    }
    const { data } = await api.post(
      `/candidates/${candidateId}/extract-resume`,
      { candidateId },
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: 90000,
      },
    )
    return data
  },

  async listResumes(id) {
    const candidateId = Number(id)
    if (!Number.isInteger(candidateId) || candidateId <= 0) {
      throw new Error('A valid candidate ID is required.')
    }
    const { data } = await api.get(`/candidates/${candidateId}/resumes`)
    return data
  },

  async generateResume(id, payload) {
    const { data } = await api.post(`/candidates/${id}/resumes/generate`, payload, {
      timeout: 90000,
    })
    return data
  },

  async updateResume(id, resumeId, payload) {
    const { data } = await api.put(
      `/candidates/${id}/resumes/${resumeId}`,
      payload,
    )
    return data
  },

  getExportResumeUrl(id, resumeId, format = 'pdf') {
    return `${API_BASE_URL}/candidates/${id}/resumes/${resumeId}/export?format=${encodeURIComponent(format)}`
  },
}

export const postService = {
  async list(params = {}) {
    const { data } = await api.get('/posts', { params })
    return data
  },

  async create(payload) {
    const { data } = await api.post('/posts', payload)
    return data
  },

  async importPost(payload) {
    const { data } = await api.post('/posts/import', payload, {
      timeout: 90000,
    })
    return data
  },

  async discoverJobs(payload) {
    const { data } = await api.post('/posts/discover', payload, {
      timeout: 90000,
    })
    return data
  },

  async getDiscoverySources() {
    const { data } = await api.get('/posts/discovery/sources')
    return data
  },

  async remove(id) {
    const { data } = await api.delete(`/posts/${id}`)
    return data
  },
}

export const recruiterService = {
  async list(params = {}) {
    const { data } = await api.get('/recruiters', { params })
    return data
  },

  async create(payload) {
    const { data } = await api.post('/recruiters', payload)
    return data
  },

  async remove(id) {
    const { data } = await api.delete(`/recruiters/${id}`)
    return data
  },
}

export const searchService = {
  async search(params = {}) {
    const { data } = await api.get('/search', { params })
    return data
  },

  async getKeywords() {
    const { data } = await api.get('/search/keywords')
    return data
  },
}

export const linkedinAuthService = {
  getLoginUrl() {
    return `${API_BASE_URL}/auth/linkedin/login`
  },

  async getStatus() {
    const { data } = await api.get('/auth/linkedin/status')
    return data
  },

  async disconnect() {
    const { data } = await api.post('/auth/linkedin/disconnect', {})
    return data
  },
}

export const googleAuthService = {
  getConnectUrl() {
    return `${API_BASE_URL}/auth/google/connect`
  },

  async getStatus() {
    const { data } = await api.get('/auth/google/status')
    return data
  },

  async disconnect() {
    const { data } = await api.post('/auth/google/disconnect', {})
    return data
  },
}

export const activityLogService = {
  async list(params = {}) {
    const { data } = await api.get('/activity-logs', { params })
    return data
  },
}

export const outreachService = {
  async getStatus() {
    const { data } = await api.get('/outreach/status')
    return data
  },

  async validateTarget(payload) {
    const { data } = await api.post('/outreach/validate', payload)
    return data
  },

  async listDrafts() {
    const { data } = await api.get('/outreach/drafts')
    return data
  },

  async generateDraft(payload) {
    const { data } = await api.post('/outreach/drafts/generate', payload, {
      timeout: 90000,
    })
    return data
  },

  async saveDraft(payload) {
    const { data } = await api.post('/outreach/drafts', payload)
    return data
  },

  async updateDraft(id, payload) {
    const { data } = await api.patch(`/outreach/drafts/${id}`, payload)
    return data
  },

  async approveDraft(id) {
    const { data } = await api.patch(`/outreach/drafts/${id}/approve`, {})
    return data
  },

  async getGmailStatus() {
    const { data } = await api.get('/outreach/gmail/status')
    return data
  },

  async updateGmailSettings(payload) {
    const { data } = await api.put('/outreach/gmail/settings', payload)
    return data
  },

  async testGmailConnection() {
    const { data } = await api.post('/outreach/gmail/test-connection', {}, {
      timeout: 30000,
    })
    return data
  },

  async sendOwnerTestEmail() {
    const { data } = await api.post('/outreach/gmail/test-email', {}, {
      timeout: 30000,
    })
    return data
  },

  async sendDraft(id, payload) {
    const { data } = await api.post(`/outreach/drafts/${id}/send`, payload, {
      timeout: 45000,
    })
    return data
  },

  async sendDirect(payload) {
    const { data } = await api.post('/outreach/send', payload, {
      timeout: 45000,
    })
    return data
  },

  async listFollowUps() {
    const { data } = await api.get('/outreach/follow-ups')
    return data
  },

  async generateFollowUp(parentId, payload = {}) {
    const { data } = await api.post(
      `/outreach/follow-ups/${parentId}/generate`,
      payload,
      { timeout: 90000 },
    )
    return data
  },

  async syncReplies() {
    const { data } = await api.post('/outreach/replies/sync', {}, {
      timeout: 45000,
    })
    return data
  },

  async rejectDraft(id, payload = {}) {
    const { data } = await api.patch(`/outreach/drafts/${id}/reject`, payload)
    return data
  },

  async deleteDraft(id) {
    const { data } = await api.delete(`/outreach/drafts/${id}`)
    return data
  },
}

export default api
