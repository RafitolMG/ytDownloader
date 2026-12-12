import { Capacitor } from '@capacitor/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { UpdateNotice } from '@/features/appUpdate/UpdateNotice'
import { updatesSupported } from '@/features/appUpdate/appUpdate'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { AudioPlayerProvider } from '@/features/player/AudioPlayerProvider'
import { AndroidAuto } from '@/features/player/AndroidAuto'
import { OfflineProvider } from '@/features/offline/OfflineProvider'
import { setJobsChangedHandler } from '@/shared/api/client'
import { ToastProvider } from '@/shared/ui/ToastProvider'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      // Drop cached data 5 min after the last observer unmounts so navigating
      // away from heavy lists (catalog/library) frees memory instead of pinning it.
      gcTime: 5 * 60_000,
    },
  },
})

setJobsChangedHandler(() => void queryClient.invalidateQueries({ queryKey: ['jobs'] }))

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <OfflineProvider>
            {/* ToastProvider wraps the player so the player can surface toasts
                (e.g. a track that fails to load). Children get both contexts. */}
            <ToastProvider>
              {updatesSupported && <UpdateNotice />}
              <AudioPlayerProvider>
                {Capacitor.getPlatform() === 'android' && <AndroidAuto />}
                {children}
              </AudioPlayerProvider>
            </ToastProvider>
          </OfflineProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
