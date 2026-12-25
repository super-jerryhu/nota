import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const url = 'https://github.com/supabase/auth/releases/download/v2.200.0/auth-v2.200.0-darwin-arm64.tar.gz'
const checksum = 'efd84a45ee53120da82cc469773c1cedd19c315dc4d271d57033b15b12b17a83'

function downloadAuth(url) {
  console.log('正在下载并校验官方 Supabase Auth 2.200.0 (macOS arm64)…')
  try {
    return execFileSync('/usr/bin/curl', [
      '-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
      '--connect-timeout', '12', '--max-time', '120', '--retry', '2', url,
    ], { maxBuffer: 64 * 1024 * 1024 })
  } catch {
    throw Error('Auth 下载失败，请按 infra/native/README.md 手动安装。')
  }
}

export async function prepareAuth(dist, download = downloadAuth) {
  if (existsSync(join(dist, 'gotrue')) && existsSync(join(dist, 'migrations'))) return
  if (existsSync(dist) || process.env.NOTA_AUTH_DIR) {
    throw Error('请检查 Auth 目录中的 gotrue 和 migrations，参见 infra/native/README.md。')
  }
  const data = await download(url)
  if (createHash('sha256').update(data).digest('hex') !== checksum) {
    throw Error('Auth SHA-256 校验失败，已取消解压。')
  }
  mkdirSync(dirname(dist), { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(dirname(dist), 'auth-download-'))
  try {
    execFileSync('/usr/bin/tar', ['-xzf', '-', '-C', temp], { input: data })
    renameSync(temp, dist)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
