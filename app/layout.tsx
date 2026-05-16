import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import { LanguageProvider } from './contexts/LanguageContext'
import './globals.css'

export const metadata: Metadata = {
  title: "Everyone's API",
  description: 'AI subscription quota marketplace control plane',
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  )
}
