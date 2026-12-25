export type LocalMode = 'dev' | 'test'
type BackendEnv = {
  DATABASE_URL: string
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
}
type LocalEnv = BackendEnv & {
  VITE_SUPABASE_URL: string
  VITE_SUPABASE_PUBLISHABLE_KEY: string
}
export function localPorts(mode: LocalMode): [number, number]
export function validateLocal(mode: LocalMode, values: BackendEnv): LocalEnv
export function localEnv(mode: LocalMode): LocalEnv
