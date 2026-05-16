'use client'

import Link from 'next/link'
import { type FormEvent, useState } from 'react'

import '../workspace.css'

const LOGIN_ENDPOINT = '/api/auth/login'

const ERROR_401 = '邮箱或密码错误'
const ERROR_403 = '账号已被禁用'
const ERROR_FALLBACK = '登录失败，请稍后重试'

type LoginPayload = Readonly<{
  email: string
  password: string
}>

function resolveErrorMessage(status: number): string {
  if (status === 401) return ERROR_401
  if (status === 403) return ERROR_403
  return ERROR_FALLBACK
}

async function resolvePostLoginRedirect(): Promise<string> {
  try {
    const res = await fetch('/api/auth/me')
    if (!res.ok) return '/buyer'
    const data = (await res.json()) as { roles?: string[] }
    const roles = data.roles ?? []
    if (roles.includes('admin')) return '/admin'
    if (roles.includes('buyer')) return '/buyer'
    if (roles.includes('supplier')) return '/supplier'
  } catch {
    // fall through to default
  }
  return '/buyer'
}

async function submitLogin(payload: LoginPayload): Promise<{ ok: boolean; errorMessage: string | null }> {
  try {
    const response = await fetch(LOGIN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (response.ok) return { ok: true, errorMessage: null }
    return { ok: false, errorMessage: resolveErrorMessage(response.status) }
  } catch {
    return { ok: false, errorMessage: ERROR_FALLBACK }
  }
}

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const trimmedEmail = email.trim()
    const trimmedPassword = password.trim()
    if (!trimmedEmail || !trimmedPassword) {
      setErrorMessage('请填写邮箱和密码')
      return
    }
    setIsSubmitting(true)
    setErrorMessage(null)
    const result = await submitLogin({ email: trimmedEmail, password: trimmedPassword })
    if (result.ok) {
      window.location.href = await resolvePostLoginRedirect()
      return
    }
    setErrorMessage(result.errorMessage)
    setIsSubmitting(false)
  }

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: 'var(--surface-base)' }}>
      <div style={{ width: '100%', maxWidth: '400px' }}>
        <div style={{ marginBottom: '32px', textAlign: 'center' }}>
          <p style={{ margin: '0 0 8px', fontFamily: 'var(--font-mono)', fontSize: '11px', fontWeight: 500, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>
            欢迎回来
          </p>
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '36px', fontWeight: 600, color: 'var(--fg-1)', lineHeight: 1.05, letterSpacing: '-0.02em' }}>
            登录账号
          </h1>
        </div>

        <div className="ws-card">
          <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="ws-field">
              <label className="ws-label" htmlFor="login-email">邮箱</label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
              />
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="login-password">密码</label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
              />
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
              {isSubmitting ? '登录中…' : '登录'}
            </button>
          </form>
        </div>

        <p style={{ marginTop: '20px', textAlign: 'center', fontSize: '13px', color: '#8a6f4d' }}>
          没有账号？{' '}
          <Link href="/register" style={{ color: '#231f20', fontWeight: 700 }}>
            立即注册
          </Link>
        </p>
      </div>
    </main>
  )
}
