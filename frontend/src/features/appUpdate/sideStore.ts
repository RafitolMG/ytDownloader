import { apiUrl } from '@/shared/api/client'

/** The source SideStore reads to offer the iPhone app and its updates. On the
 *  web apiUrl stays relative, and SideStore needs the whole address. */
export const SIDESTORE_SOURCE = new URL(apiUrl('/api/app/sidestore.json'), window.location.origin).href

/** Opens SideStore, where the update is waiting. Capacitor hands a top-level
 *  navigation to another scheme to iOS; without SideStore nothing happens. */
export async function openSideStore(): Promise<boolean> {
  window.location.href = 'sidestore://'
  return true
}

/** Link that makes SideStore add the source. */
export function sideStoreAddSource(): string {
  return `sidestore://source?url=${encodeURIComponent(SIDESTORE_SOURCE)}`
}
