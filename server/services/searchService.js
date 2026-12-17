import { SUPPORTED_KEYWORDS } from './constants.js'
import { listPosts } from './postService.js'
import { listRecruiters } from './recruiterService.js'

/**
 * Searches job posts and recruiter leads with keyword, 24h, and US-only filters.
 */
export function searchPlatform(db, filters = {}) {
  const posts = listPosts(db, filters)
  const recruiters = listRecruiters(db, filters)

  return {
    posts,
    recruiters,
    totalPosts: posts.length,
    totalRecruiters: recruiters.length,
    supportedKeywords: SUPPORTED_KEYWORDS,
    appliedFilters: {
      q: filters.q || '',
      keyword: filters.keyword || '',
      keywords: filters.keywords || [],
      last24Hours: Boolean(filters.last24Hours),
      usOnly: Boolean(filters.usOnly),
      includeSample: filters.includeSample !== false,
    },
  }
}
