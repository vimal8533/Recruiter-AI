import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { env } from '../config/env.js'
import { AppError } from './errorHandler.js'

export const DEFAULT_RESUME_UPLOAD_DIR = env.resumeUploadDir
export const MAX_RESUME_SIZE_BYTES = 5 * 1024 * 1024

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx'])
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])

const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
const DOCX_ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]) // PK..

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESUME_SIZE_BYTES,
    files: 1,
  },
  fileFilter(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(
        new AppError('Only .pdf and .docx resume files are allowed.', 400),
      )
    }
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      return cb(
        new AppError(
          'Invalid resume MIME type. Only PDF and DOCX files are allowed.',
          400,
        ),
      )
    }
    return cb(null, true)
  },
})

export function parseResumeUpload(req, res, next) {
  const contentType = req.headers['content-type'] || ''
  if (!contentType.includes('multipart/form-data')) {
    return next()
  }

  upload.single('resume')(req, res, (err) => {
    if (!err) return next()
    if (err instanceof AppError) return next(err)
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError('Resume file must be 5 MB or smaller.', 400),
        )
      }
      return next(new AppError(`File upload error: ${err.message}`, 400))
    }
    return next(err)
  })
}

export function validateResumeBuffer(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new AppError('Invalid resume file buffer.', 400)
  }

  const ext = path.extname(file.originalname || '').toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw new AppError('Only valid PDF and DOCX resume files are allowed.', 400)
  }

  if (file.size <= 0 || file.size > MAX_RESUME_SIZE_BYTES) {
    throw new AppError('Resume file size must be between 1 byte and 5 MB.', 400)
  }

  if (ext === '.pdf') {
    const header = file.buffer.subarray(0, PDF_MAGIC.length)
    if (!header.equals(PDF_MAGIC)) {
      throw new AppError(
        'Invalid PDF file signature. Upload a genuine PDF document.',
        400,
      )
    }
  } else if (ext === '.docx') {
    const header = file.buffer.subarray(0, DOCX_ZIP_MAGIC.length)
    if (!header.equals(DOCX_ZIP_MAGIC)) {
      throw new AppError(
        'Invalid DOCX file signature. Upload a genuine DOCX document.',
        400,
      )
    }
  }

  return ext
}

export function persistValidatedResume(
  file,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  const ext = validateResumeBuffer(file)
  const resolvedDir = path.resolve(uploadDir)
  fs.mkdirSync(resolvedDir, { recursive: true })

  const storedName = `${crypto.randomUUID()}${ext}`
  const targetPath = path.join(resolvedDir, storedName)
  fs.writeFileSync(targetPath, file.buffer, { flag: 'wx' })

  const safeOriginalName = path
    .basename(file.originalname || `resume${ext}`)
    .replace(/[^\w.\- ]+/g, '_')

  return {
    resumeOriginalName: safeOriginalName,
    resumeStoredName: storedName,
    resumeMimeType: file.mimetype,
    resumeSize: file.size,
  }
}

export function removeResumeFile(
  storedName,
  uploadDir = DEFAULT_RESUME_UPLOAD_DIR,
) {
  if (!storedName || typeof storedName !== 'string') return
  const safeBase = path.basename(storedName)
  const targetPath = path.join(path.resolve(uploadDir), safeBase)
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath)
  }
}
