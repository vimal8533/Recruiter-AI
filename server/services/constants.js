export const SUPPORTED_KEYWORDS = [
  'Java Developer',
  'C2C',
  'Bench',
  'Sales',
  'W2',
  'Full-Time',
  'Hotlist',
]

export const POST_CLASSIFICATIONS = [
  'C2C',
  'W2',
  'Full-Time',
  'Contract',
  'Bench Sales',
  'Hotlist',
  'Unknown',
]

export const ALLOWED_CONTRACT_TYPES = [
  'C2C',
  'W2',
  'Full-Time',
  'Contract',
  'Bench',
  'Bench Sales',
  'Hotlist',
  'Unknown',
]

export function parseJsonArrayColumn(raw) {
  if (Array.isArray(raw)) return raw
  try {
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export const parseKeywordsColumn = parseJsonArrayColumn
