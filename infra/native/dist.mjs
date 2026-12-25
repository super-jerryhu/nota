import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const url = 'https://github.com/supabase/auth/releases/download/v2.200.0/auth-v2.200.0-darwin-arm64.tar.gz'
const checksum = 'efd84a45ee53120da82cc469773c1cedd19c315dc4d271d57033b15b12b17a83'

function downloadAuth(url, archive) {
  console.log('正在下载并校验官方 Supabase Auth 2.200.0 (macOS arm64)…')
  try {
    execFileSync('/usr/bin/curl', [
      '-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
      '--connect-timeout', '12', '--max-time', '600', '--speed-limit', '1024', '--speed-time', '45',
      '--retry', '2', '--max-filesize', '67108864', '--output', archive, url,
    ])
    return readFileSync(archive)
  } catch {
    throw Error('Auth 下载失败，请按 infra/native/README.md 手动安装。')
  }
}

export async function prepareAuth(dist, download = downloadAuth) {
  if (existsSync(join(dist, 'gotrue')) && existsSync(join(dist, 'migrations'))) return
  if (existsSync(dist) || process.env.NOTA_AUTH_DIR) {
    throw Error('请检查 Auth 目录中的 gotrue 和 migrations，参见 infra/native/README.md。')
  }
  mkdirSync(dirname(dist), { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(dirname(dist), 'auth-download-'))
  try {
    const data = await download(url, join(temp, 'auth.tar.gz'))
    if (createHash('sha256').update(data).digest('hex') !== checksum) {
      throw Error('Auth SHA-256 校验失败，已取消解压。')
    }
    const extracted = join(temp, 'dist')
    mkdirSync(extracted)
    execFileSync('/usr/bin/tar', ['-xzf', '-', '-C', extracted], { input: data })
    renameSync(extracted, dist)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
