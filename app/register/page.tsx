'use client'

import Link from 'next/link'
import { type FormEvent, useState } from 'react'

import '../workspace.css'

const REGISTER_ENDPOINT = '/api/auth/register'

const MIN_PASSWORD_LENGTH = 8

const ERROR_EMAIL_TAKEN = '该邮箱已被注册'
const ERROR_FALLBACK = '注册失败，请稍后重试'

type RegisterPayload = Readonly<{
  email: string
  password: string
  displayName: string
}>

type FieldErrors = Readonly<{
  displayName?: string
  email?: string
  password?: string
}>

function validateFields(displayName: string, email: string, password: string): FieldErrors | null {
  const errors: Record<string, string> = {}
  if (!displayName) errors.displayName = '请填写显示名称'
  if (!email) errors.email = '请填写邮箱'
  if (!password) errors.password = '请填写密码'
  else if (password.length < MIN_PASSWORD_LENGTH) errors.password = `密码至少需要 ${MIN_PASSWORD_LENGTH} 位字符`
  return Object.keys(errors).length > 0 ? Object.freeze(errors) : null
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readErrorCode(body: unknown): string | null {
  if (!isPlainRecord(body)) return null
  const error = body.error
  return typeof error === 'string' ? error : null
}

function readFieldError(body: unknown): string | null {
  if (!isPlainRecord(body)) return null
  const fieldError = body.fieldError
  return typeof fieldError === 'string' && fieldError.length > 0 ? fieldError : null
}

async function resolveRegisterError(response: Response): Promise<string> {
  if (response.status !== 400) return ERROR_FALLBACK
  try {
    const body: unknown = await response.json()
    const code = readErrorCode(body)
    if (code === 'email_taken') return ERROR_EMAIL_TAKEN
    if (code === 'invalid_input') {
      const fieldError = readFieldError(body)
      return fieldError ?? ERROR_FALLBACK
    }
    return ERROR_FALLBACK
  } catch {
    return ERROR_FALLBACK
  }
}

async function submitRegister(payload: RegisterPayload): Promise<{ ok: boolean; errorMessage: string | null }> {
  try {
    const response = await fetch(REGISTER_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (response.status === 201) return { ok: true, errorMessage: null }
    const errorMessage = await resolveRegisterError(response)
    return { ok: false, errorMessage }
  } catch {
    return { ok: false, errorMessage: ERROR_FALLBACK }
  }
}

export default function RegisterPage() {
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const trimmedDisplayName = displayName.trim()
    const trimmedEmail = email.trim()
    const trimmedPassword = password.trim()

    const errors = validateFields(trimmedDisplayName, trimmedEmail, trimmedPassword)
    if (errors !== null) {
      setFieldErrors(errors)
      setErrorMessage(null)
      return
    }

    setFieldErrors(null)
    setErrorMessage(null)
    setIsSubmitting(true)

    const result = await submitRegister({
      displayName: trimmedDisplayName,
      email: trimmedEmail,
      password: trimmedPassword,
    })

    if (result.ok) {
      window.location.href = '/'
      return
    }

    setErrorMessage(result.errorMessage)
    setIsSubmitting(false)
  }

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div style={{ width: '100%', maxWidth: '400px' }}>
        <div style={{ marginBottom: '32px', textAlign: 'center' }}>
          <p style={{ margin: '0 0 8px', fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase', color: '#8a6f4d' }}>
            创建账号
          </p>
          <h1 style={{ margin: 0, fontFamily: 'Georgia, serif', fontSize: '36px', fontWeight: 400, color: '#231f20', lineHeight: 1.1 }}>
            立即注册
          </h1>
        </div>

        <div className="ws-card">
          <form method="post" action={REGISTER_ENDPOINT} onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="ws-field">
              <label className="ws-label" htmlFor="register-display-name">显示名称</label>
              <input
                id="register-display-name"
                name="displayName"
                type="text"
                autoComplete="name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="您的名称"
              />
              {fieldErrors?.displayName !== undefined ? (
                <span style={{ fontSize: '12px', color: '#c85042' }}>{fieldErrors.displayName}</span>
              ) : null}
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="register-email">邮箱</label>
              <input
                id="register-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
              />
              {fieldErrors?.email !== undefined ? (
                <span style={{ fontSize: '12px', color: '#c85042' }}>{fieldErrors.email}</span>
              ) : null}
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="register-password">密码</label>
              <input
                id="register-password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={`至少 ${MIN_PASSWORD_LENGTH} 位字符`}
              />
              {fieldErrors?.password !== undefined ? (
                <span style={{ fontSize: '12px', color: '#c85042' }}>{fieldErrors.password}</span>
              ) : null}
            </div>

            {errorMessage !== null ? (
              <div className="ws-alert ws-alert-error" role="alert" style={{ marginTop: '4px' }}>
                {errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={isSubmitting}
              style={{ marginTop: '16px', width: '100%', padding: '14px 16px', fontSize: '14px' }}
            >
              {isSubmitting ? '注册中…' : '创建账号'}
            </button>
          </form>
        </div>

        <p style={{ marginTop: '20px', textAlign: 'center', fontSize: '13px', color: '#8a6f4d' }}>
          已有账号？{' '}
          <Link href="/login" style={{ color: '#231f20', fontWeight: 700 }}>
            直接登录
          </Link>
        </p>
      </div>
    </main>
  )
}
