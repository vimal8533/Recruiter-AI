import path from 'node:path'
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'
import PDFDocument from 'pdfkit'

/**
 * Extracts plain text from a validated PDF or DOCX buffer.
 * Returns empty string if a synthetic/image-only file contains no extractable text.
 */
export async function extractResumeText(buffer, originalName = '', mimeType = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return ''

  const ext = path.extname(originalName || '').toLowerCase()

  try {
    if (ext === '.pdf' || mimeType === 'application/pdf') {
      const parser = new PDFParse({ data: buffer })
      try {
        const result = await parser.getText()
        const raw = (result?.text || '')
          .replace(/\n*--\s*\d+\s+of\s+\d+\s*--\s*/g, '\n')
          .trim()
        return raw.slice(0, 25000)
      } finally {
        await parser.destroy().catch(() => {})
      }
    }

    if (
      ext === '.docx' ||
      mimeType ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      const result = await mammoth.extractRawText({ buffer })
      return (result?.value || '').trim().slice(0, 25000)
    }
  } catch {
    return ''
  }

  return ''
}

const KNOWN_TECHNICAL_SKILLS = [
  ['Spring Boot', /\bspring\s*boot\b/i],
  ['Spring MVC', /\bspring\s*mvc\b/i],
  ['Spring Cloud', /\bspring\s*cloud\b/i],
  ['Spring Security', /\bspring\s*security\b/i],
  ['Microservices', /\bmicroservices?\b/i],
  ['JavaScript', /\bjavascript\b/i],
  ['TypeScript', /\btypescript\b/i],
  ['Java', /\bjava\b(?!script)/i],
  ['Python', /\bpython\b/i],
  ['Golang', /\bgolang\b/i],
  ['C++', /(?:^|[\s,;|(/])c\+\+(?=$|[\s,;|)./])/i],
  ['C#', /(?:^|[\s,;|(/])c#(?=$|[\s,;|)./])/i],
  ['.NET Core', /\.net\s*core\b/i],
  ['.NET', /(?:^|[\s,;|(/])\.net\b(?!\s*core)/i],
  ['Hibernate', /\bhibernate\b/i],
  ['JPA', /\bjpa\b/i],
  ['Maven', /\bmaven\b/i],
  ['Gradle', /\bgradle\b/i],
  ['JUnit', /\bjunit\b/i],
  ['Mockito', /\bmockito\b/i],
  ['Kafka', /\bkafka\b/i],
  ['RabbitMQ', /\brabbitmq\b/i],
  ['REST API', /\brest(?:ful)?\s*apis?\b/i],
  ['GraphQL', /\bgraphql\b/i],
  ['gRPC', /\bgrpc\b/i],
  ['React', /\breact(?:\.js|js)?\b/i],
  ['Angular', /\bangular\b/i],
  ['Vue.js', /\bvue(?:\.js|js)?\b/i],
  ['Node.js', /\bnode(?:\.js|js)\b/i],
  ['Express.js', /\bexpress(?:\.js)?\b/i],
  ['Next.js', /\bnext(?:\.js|js)\b/i],
  ['PostgreSQL', /\bpostgres(?:ql)?\b/i],
  ['MySQL', /\bmysql\b/i],
  ['Oracle', /\boracle\b/i],
  ['SQL', /\bsql\b(?!\s*server)/i],
  ['SQL Server', /\bsql\s*server\b/i],
  ['MongoDB', /\bmongodb\b/i],
  ['Redis', /\bredis\b/i],
  ['Cassandra', /\bcassandra\b/i],
  ['DynamoDB', /\bdynamodb\b/i],
  ['Elasticsearch', /\belasticsearch\b/i],
  ['AWS', /\baws\b|\bamazon\s+web\s+services\b/i],
  ['Azure', /\bazure\b/i],
  ['GCP', /\bgcp\b|\bgoogle\s+cloud\b/i],
  ['Docker', /\bdocker\b/i],
  ['Kubernetes', /\bkubernetes\b|\bk8s\b/i],
  ['Terraform', /\bterraform\b/i],
  ['Jenkins', /\bjenkins\b/i],
  ['CI/CD', /\bci\s*\/\s*cd\b/i],
  ['Git', /\bgit\b(?!hub|lab)/i],
  ['GitHub Actions', /\bgithub\s+actions\b/i],
  ['Linux', /\blinux\b/i],
  ['Spark', /\b(?:apache\s+)?spark\b/i],
  ['Snowflake', /\bsnowflake\b/i],
  ['Databricks', /\bdatabricks\b/i],
  ['ETL', /\betl\b/i],
  ['Salesforce', /\bsalesforce\b/i],
  ['ServiceNow', /\bservicenow\b/i],
  ['SAP', /\bsap\b/i],
  ['Agile', /\bagile\b/i],
  ['Scrum', /\bscrum\b/i],
]

const KNOWN_TARGET_ROLES = [
  ['Senior Java Developer', /\bsenior\s+java\s+developer\b/i],
  ['Java Full Stack Developer', /\bjava\s+full[\s-]*stack\s+developer\b/i],
  ['Java Backend Developer', /\bjava\s+backend\s+developer\b/i],
  ['Java Developer', /\bjava\s+developer\b/i],
  ['Full Stack Developer', /\bfull[\s-]*stack\s+(?:developer|engineer)\b/i],
  ['Backend Developer', /\bbackend\s+(?:developer|engineer)\b/i],
  ['Senior Software Engineer', /\bsenior\s+software\s+engineer\b/i],
  ['Software Engineer', /\bsoftware\s+engineer\b/i],
  ['DevOps Engineer', /\bdevops\s+engineer\b/i],
  ['Cloud Engineer', /\bcloud\s+engineer\b/i],
  ['Data Engineer', /\bdata\s+engineer\b/i],
  ['Solutions Architect', /\bsolutions?\s+architect\b/i],
  ['Technical Lead', /\b(?:technical|tech)\s+lead\b/i],
  ['QA Automation Engineer', /\bqa\s+automation\s+engineer\b/i],
  ['QA Engineer', /\bqa\s+engineer\b/i],
  ['Scrum Master', /\bscrum\s+master\b/i],
  ['Business Analyst', /\bbusiness\s+analyst\b/i],
]

const WORK_AUTHORIZATION_PATTERNS = [
  ['US Citizen', /\bu\.?\s*s\.?\s*citizen\b/i],
  ['Green Card', /\bgreen\s*card\b|\bpermanent\s+resident\b/i],
  ['GC-EAD', /\bgc[\s-]*ead\b/i],
  ['H4 EAD', /\bh[\s-]*4\s*ead\b/i],
  ['L2 EAD', /\bl[\s-]*2\s*ead\b/i],
  ['H1B', /\bh[\s-]*1b\b/i],
  ['STEM OPT', /\bstem\s+opt\b/i],
  ['OPT', /\bopt\b/i],
  ['CPT', /\bcpt\b/i],
  ['TN Visa', /\btn\s+visa\b/i],
  ['EAD', /\bead\b/i],
]

/**
 * Deterministically extracts only factual skills, experience duration,
 * explicit role titles, and explicit work authorization present verbatim
 * inside extracted PDF/DOCX resume text. Never fabricates missing details.
 */
export function extractFactualResumeProfile(resumeText = '') {
  const text = typeof resumeText === 'string' ? resumeText.trim() : ''
  if (!text) {
    return {
      skills: [],
      experience: '',
      targetRoles: [],
      workAuthorization: '',
    }
  }

  const skillSet = new Map()
  const addSkill = (rawSkill) => {
    const cleaned = String(rawSkill || '')
      .trim()
      .replace(/^[-•*\s]+|[-•*\s.]+$/g, '')
    if (!cleaned || cleaned.length < 2 || cleaned.length > 40) return
    const key = cleaned.toLowerCase()
    if (!skillSet.has(key)) {
      skillSet.set(key, cleaned)
    }
  }

  for (const [label, regex] of KNOWN_TECHNICAL_SKILLS) {
    if (regex.test(text)) {
      addSkill(label)
    }
  }

  // Also read explicit Skills/Technologies heading lines if present
  const skillLineMatches = text.matchAll(
    /(?:^|\n)\s*(?:technical\s+skills|core\s+skills|skills|technologies|core\s+competencies)\s*:\s*([^\n]{2,300})/gi,
  )
  for (const match of skillLineMatches) {
    const parts = match[1].split(/[,|•;/]/)
    for (const part of parts) {
      const candidateSkill = part.trim()
      if (
        candidateSkill &&
        candidateSkill.length >= 2 &&
        candidateSkill.length <= 35 &&
        !/\b(and|with|including|years|experience)\b/i.test(candidateSkill)
      ) {
        addSkill(candidateSkill)
      }
    }
  }

  // Extract explicit years of experience only if stated in the resume text
  let experience = ''
  const expPatterns = [
    /\b(\d{1,2}\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience)\b/i,
    /(?:experience|total\s+experience)\s*:\s*(\d{1,2}\+?\s*(?:years?|yrs?)[^\n,.]{0,25})/i,
    /\b(\d{1,2}\+?\s*(?:years?|yrs?))\b/i,
  ]
  for (const pattern of expPatterns) {
    const match = text.match(pattern)
    if (match?.[1]) {
      const yearsNum = Number.parseInt(match[1], 10)
      if (Number.isFinite(yearsNum) && yearsNum >= 1 && yearsNum <= 45) {
        experience = match[1].trim()
        break
      }
    }
  }

  // Extract explicit target role titles present in resume text without redundant substrings
  const targetRoles = []
  for (const [roleTitle, regex] of KNOWN_TARGET_ROLES) {
    if (regex.test(text)) {
      const lowerRole = roleTitle.toLowerCase()
      const subsumed = targetRoles.some((existing) =>
        existing.toLowerCase().includes(lowerRole),
      )
      if (!subsumed) {
        targetRoles.push(roleTitle)
      }
      if (targetRoles.length >= 5) break
    }
  }

  let workAuthorization = ''
  for (const [label, regex] of WORK_AUTHORIZATION_PATTERNS) {
    if (regex.test(text)) {
      workAuthorization = label
      break
    }
  }

  return {
    skills: Array.from(skillSet.values()).slice(0, 25),
    experience,
    targetRoles,
    workAuthorization,
  }
}

export async function exportResumeAsPdfBuffer({ title, content }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 48, bottom: 48, left: 52, right: 52 },
    })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    if (title) {
      doc.font('Helvetica-Bold').fontSize(14).text(title, { align: 'left' })
      doc.moveDown(0.5)
    }

    const lines = String(content || '').split(/\r?\n/)
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) {
        doc.moveDown(0.35)
        continue
      }

      const isSectionHeading =
        /^[A-Z][A-Z\s&/]{2,40}$/.test(trimmed) ||
        /^#{1,3}\s+/.test(trimmed)

      if (isSectionHeading) {
        const cleanHeading = trimmed.replace(/^#{1,3}\s+/, '')
        doc.moveDown(0.25)
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .text(cleanHeading, { align: 'left' })
        doc.moveDown(0.15)
      } else {
        doc
          .font('Helvetica')
          .fontSize(10)
          .text(trimmed, { align: 'left', lineGap: 2 })
      }
    }

    doc.end()
  })
}

export async function exportResumeAsDocxBuffer({ title, content }) {
  const children = []

  if (title) {
    children.push(
      new Paragraph({
        text: title,
        heading: HeadingLevel.HEADING_1,
        spacing: { after: 160 },
      }),
    )
  }

  const lines = String(content || '').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      children.push(new Paragraph({ text: '' }))
      continue
    }

    const isSectionHeading =
      /^[A-Z][A-Z\s&/]{2,40}$/.test(trimmed) || /^#{1,3}\s+/.test(trimmed)

    if (isSectionHeading) {
      children.push(
        new Paragraph({
          text: trimmed.replace(/^#{1,3}\s+/, ''),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 160, after: 80 },
        }),
      )
    } else {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed, size: 22 })],
          spacing: { after: 60 },
        }),
      )
    }
  }

  const doc = new Document({
    sections: [{ children }],
  })

  return Packer.toBuffer(doc)
}
