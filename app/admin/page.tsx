import { redirect } from 'next/navigation'

export default function AdminRedirectPage(): never {
  redirect('/dashboard')
}
