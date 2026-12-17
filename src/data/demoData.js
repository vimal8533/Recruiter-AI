/**
 * Initial dashboard metrics are strictly zeroed until real backend data exists.
 */
export const INITIAL_METRICS = {
  postsFound: 0,
  recruitersFound: 0,
  candidatesCount: 0,
  emailsSent: 0,
  pendingEmails: 0,
}

/**
 * Clearly labeled DEMO DATA for UI preview and learning purposes only.
 * No live LinkedIn scraping or email delivery is performed.
 */
export const DEMO_POSTS = [
  {
    id: 'demo-post-1',
    title: 'Senior React / Node.js C2C Contract (6+ Months, Remote)',
    author: 'Jordan Patel (Demo Recruiter)',
    agency: 'Apex Talent Partners [Demo]',
    contractType: 'C2C / Corp-to-Corp',
    location: 'Remote (US)',
    postedLabel: 'Demo Sample',
    isDemo: true,
  },
  {
    id: 'demo-post-2',
    title: 'Cloud DevOps Engineer — AWS & Terraform (C2C Only)',
    author: 'Elena Gomez (Demo Recruiter)',
    agency: 'Northstar Staffing [Demo]',
    contractType: 'C2C / W2',
    location: 'Austin, TX (Hybrid)',
    postedLabel: 'Demo Sample',
    isDemo: true,
  },
]

export const DEMO_RECRUITERS = [
  {
    id: 'demo-rec-1',
    name: 'Jordan Patel',
    role: 'Technical Recruiter — C2C Contracts',
    company: 'Apex Talent Partners [Demo]',
    email: 'jordan.patel@example.invalid',
    status: 'Demo Lead',
    isDemo: true,
  },
  {
    id: 'demo-rec-2',
    name: 'Elena Gomez',
    role: 'Senior Staffing Lead',
    company: 'Northstar Staffing [Demo]',
    email: 'elena.gomez@example.invalid',
    status: 'Demo Lead',
    isDemo: true,
  },
]

export const DEMO_EMAIL_DRAFTS = [
  {
    id: 'demo-email-1',
    recipient: 'jordan.patel@example.invalid',
    subject: '[DEMO DRAFT] C2C Availability — Senior Full-Stack Engineer',
    template: 'C2C Bench Introduction',
    status: 'Demo Draft (Sending Disabled)',
    isDemo: true,
  },
]

export const DEMO_ACTIVITY_LOGS = [
  {
    id: 'demo-log-1',
    timestamp: 'Placeholder Event',
    category: 'System',
    message: 'Manual Review Mode initialized with zeroed live metrics.',
    status: 'Demo Data',
    isDemo: true,
  },
  {
    id: 'demo-log-2',
    timestamp: 'Placeholder Event',
    category: 'Compliance',
    message: 'LinkedIn scraping and live SMTP sending remain disabled.',
    status: 'Demo Data',
    isDemo: true,
  },
]
