import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useInRouterContext, useLocation } from 'react-router-dom'
import { Button } from './Button.tsx'
import styles from './Toast.module.css'

export interface ToastOptions {
  action?: { label: string; onClick(): void }
  /**
   * Stays until it is dismissed (a Dismiss button, reachable by keyboard) or the runner goes to
   * another page, instead of going after a few seconds. For an Undo that a timer would race.
   */
  sticky?: boolean
}

export interface ToastApi {
  show(message: string, opts?: ToastOptions): void
}

interface ToastItem {
  id: number
  message: string
  action?: ToastOptions['action']
  sticky: boolean
}

const TOAST_MS = 4000

/** Outside a provider (a page rendered on its own in a test) showing a toast does nothing. */
const ToastContext = createContext<ToastApi>({
  show: () => {},
})

export function useToast(): ToastApi {
  return useContext(ToastContext)
}

/** Drops the sticky toasts when the path changes: they belong to the page that raised them. */
function DropStickyOnNavigation({ drop }: { drop: () => void }) {
  const { pathname } = useLocation()
  const last = useRef(pathname)
  useEffect(() => {
    if (last.current === pathname) return
    last.current = pathname
    drop()
  }, [pathname, drop])
  return null
}

/** Hosts the live region; toasts last 4 s unless sticky. Errors belong in the form, not here. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) clearTimeout(timer)
    timers.current.delete(id)
    setToasts((current) => current.filter((t) => t.id !== id))
  }, [])

  const show = useCallback(
    (message: string, opts?: ToastOptions) => {
      const id = nextId.current
      nextId.current += 1
      const sticky = opts?.sticky === true
      setToasts((current) => [...current, { id, message, action: opts?.action, sticky }])
      if (sticky) return
      timers.current.set(
        id,
        setTimeout(() => {
          dismiss(id)
        }, TOAST_MS),
      )
    },
    [dismiss],
  )

  /** A sticky toast belongs to the page it was raised on. */
  const dropSticky = useCallback(() => {
    setToasts((current) =>
      current.some((t) => t.sticky) ? current.filter((t) => !t.sticky) : current,
    )
  }, [])

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [])

  const api = useMemo<ToastApi>(() => ({ show }), [show])
  const inRouter = useInRouterContext()

  return (
    <ToastContext.Provider value={api}>
      {children}
      {inRouter ? <DropStickyOnNavigation drop={dropSticky} /> : null}
      <div role="status" className={styles.region}>
        {toasts.map((toast) => (
          <div key={toast.id} className={styles.toast}>
            <span>{toast.message}</span>
            {toast.action ? (
              <Button
                variant="quiet"
                onClick={() => {
                  toast.action?.onClick()
                  dismiss(toast.id)
                }}
              >
                {toast.action.label}
              </Button>
            ) : null}
            {toast.sticky ? (
              <Button
                variant="quiet"
                onClick={() => {
                  dismiss(toast.id)
                }}
              >
                Dismiss
              </Button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
