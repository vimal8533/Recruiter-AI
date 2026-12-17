function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
}

const SAMPLE_POSTS = [
  {
    title: '[Sample Data] Senior Java Developer — Microservices (C2C Only)',
    description:
      'Sample requirement for a Senior Java Developer (Spring Boot, Kafka, AWS) on a 12-month Corp-to-Corp engagement.',
    author_name: 'Jordan Patel (Sample)',
    agency: 'Apex Talent Partners [Sample Data]',
    contract_type: 'C2C',
    keywords: ['Java Developer', 'C2C'],
    location: 'Austin, TX (Remote US)',
    is_us_based: 1,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(3),
  },
  {
    title: '[Sample Data] Bench Sales Recruiter / Hotlist Partner Needed',
    description:
      'Sample posting seeking US IT Bench Sales specialists with active C2C and W2 vendor networks.',
    author_name: 'Elena Gomez (Sample)',
    agency: 'Northstar Staffing [Sample Data]',
    contract_type: 'Full-Time',
    keywords: ['Bench', 'Sales', 'Hotlist', 'Full-Time'],
    location: 'Dallas, TX (Hybrid)',
    is_us_based: 1,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(8),
  },
  {
    title: '[Sample Data] Lead Java Developer — W2 / C2C Financial Services',
    description:
      'Sample US-based contract role open to both W2 and C2C consultants with Java 17 and Kubernetes experience.',
    author_name: 'Marcus Chen (Sample)',
    agency: 'Meridian Tech Group [Sample Data]',
    contract_type: 'W2',
    keywords: ['Java Developer', 'W2', 'C2C'],
    location: 'New York, NY',
    is_us_based: 1,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(18),
  },
  {
    title: '[Sample Data] Weekly Bench Hotlist — Java & Cloud Consultants',
    description:
      'Sample hotlist broadcast featuring available Java Developer and DevOps bench talent for immediate C2C placement.',
    author_name: 'Priya Nair (Sample)',
    agency: 'Summit Bench Network [Sample Data]',
    contract_type: 'C2C',
    keywords: ['Hotlist', 'Bench', 'Java Developer', 'C2C'],
    location: 'Chicago, IL (Remote US)',
    is_us_based: 1,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(36),
  },
  {
    title: '[Sample Data] Enterprise Account Sales Lead — IT Staffing',
    description:
      'Sample Full-Time staffing sales leadership opening supporting W2 and C2C client accounts.',
    author_name: 'Hannah Brooks (Sample)',
    agency: 'Vertex Workforce [Sample Data]',
    contract_type: 'Full-Time',
    keywords: ['Sales', 'Full-Time', 'W2'],
    location: 'Atlanta, GA',
    is_us_based: 1,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(52),
  },
  {
    title: '[Sample Data] Backend Java Developer (Non-US Remote)',
    description:
      'Sample international posting outside the United States for testing US-only location filtering.',
    author_name: 'Liam OConnor (Sample)',
    agency: 'Atlantic Solutions [Sample Data]',
    contract_type: 'Full-Time',
    keywords: ['Java Developer', 'Full-Time'],
    location: 'Toronto, Canada',
    is_us_based: 0,
    source: 'sample_seed',
    is_sample: 1,
    posted_at: hoursAgoIso(6),
  },
]

const SAMPLE_RECRUITERS = [
  {
    name: 'Jordan Patel',
    role: 'Technical Recruiter — Java & C2C Contracts',
    company: 'Apex Talent Partners [Sample Data]',
    email: 'jordan.patel@example.invalid',
    location: 'Austin, TX',
    is_us_based: 1,
    keywords: ['Java Developer', 'C2C'],
    status: 'Sample Lead',
    is_sample: 1,
  },
  {
    name: 'Elena Gomez',
    role: 'Senior Bench Sales Lead',
    company: 'Northstar Staffing [Sample Data]',
    email: 'elena.gomez@example.invalid',
    location: 'Dallas, TX',
    is_us_based: 1,
    keywords: ['Bench', 'Sales', 'Hotlist', 'Full-Time'],
    status: 'Sample Lead',
    is_sample: 1,
  },
  {
    name: 'Marcus Chen',
    role: 'Lead W2 & C2C Recruiter',
    company: 'Meridian Tech Group [Sample Data]',
    email: 'marcus.chen@example.invalid',
    location: 'New York, NY',
    is_us_based: 1,
    keywords: ['Java Developer', 'W2', 'C2C'],
    status: 'Sample Lead',
    is_sample: 1,
  },
  {
    name: 'Priya Nair',
    role: 'Hotlist & Bench Coordinator',
    company: 'Summit Bench Network [Sample Data]',
    email: 'priya.nair@example.invalid',
    location: 'Chicago, IL',
    is_us_based: 1,
    keywords: ['Hotlist', 'Bench', 'C2C'],
    status: 'Sample Lead',
    is_sample: 1,
  },
  {
    name: 'Liam OConnor',
    role: 'International Talent Partner',
    company: 'Atlantic Solutions [Sample Data]',
    email: 'liam.oconnor@example.invalid',
    location: 'Toronto, Canada',
    is_us_based: 0,
    keywords: ['Java Developer', 'Full-Time'],
    status: 'Sample Lead',
    is_sample: 1,
  },
]

/**
 * Seeds clearly labelled sample data idempotently when tables are empty.
 */
export function seedSampleData(db) {
  const postCount = db.prepare('SELECT COUNT(*) AS count FROM job_posts').get()
  if (postCount.count === 0) {
    const insertPost = db.prepare(`
      INSERT INTO job_posts (
        title, description, author_name, agency, contract_type,
        keywords, location, is_us_based, source, is_sample, posted_at
      ) VALUES (
        @title, @description, @author_name, @agency, @contract_type,
        @keywords, @location, @is_us_based, @source, @is_sample, @posted_at
      )
    `)

    const insertManyPosts = db.transaction((rows) => {
      for (const row of rows) {
        insertPost.run({ ...row, keywords: JSON.stringify(row.keywords) })
      }
    })
    insertManyPosts(SAMPLE_POSTS)
  }

  const recruiterCount = db
    .prepare('SELECT COUNT(*) AS count FROM recruiters')
    .get()
  if (recruiterCount.count === 0) {
    const insertRecruiter = db.prepare(`
      INSERT INTO recruiters (
        name, role, company, email, location, is_us_based, keywords, status,
        is_sample, is_test_data, email_deliverable, outreach_blocked, outreach_block_reason
      ) VALUES (
        @name, @role, @company, @email, @location, @is_us_based, @keywords, @status,
        @is_sample, 0, 0, 1, 'Sample seed record; Reserved example/test domain (non-deliverable)'
      )
    `)

    const insertManyRecruiters = db.transaction((rows) => {
      for (const row of rows) {
        insertRecruiter.run({ ...row, keywords: JSON.stringify(row.keywords) })
      }
    })
    insertManyRecruiters(SAMPLE_RECRUITERS)
  }
}
