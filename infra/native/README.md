# 本机启动方式（Apple Silicon）

在 Apple Silicon 上准备好 Homebrew PostgreSQL 17 后，运行 `pnpm demo` 即可自动准备 Auth 并启动网页。下文用于手动安装或独立运行测试。它使用 PostgreSQL 17 和官方 Supabase Auth，不启动完整 Supabase。仅提供本项目用到的数据库与邮箱注册、登录接口，注册自动确认。不要用于公网部署或真实用户数据。

准备 Node.js 22.14+、Homebrew PostgreSQL 17 命令行工具和 [Supabase Auth v2.200.0 官方发行包](https://github.com/supabase/auth/releases/tag/v2.200.0)。下载 `auth-v2.200.0-darwin-arm64.tar.gz` 后核验 SHA-256 为 `efd84a45ee53120da82cc469773c1cedd19c315dc4d271d57033b15b12b17a83`。只有 `pnpm demo` 会在缺少发行包时联网下载，`infra/native/start.mjs` 使用已安装的文件。

若文件位于下载目录，在仓库根目录操作。

```sh
archive="$HOME/Downloads/auth-v2.200.0-darwin-arm64.tar.gz"
shasum -a 256 "$archive"
# 核对上面的摘要后继续
mkdir -p .local/auth-dist
tar -xzf "$archive" -C .local/auth-dist
```

让 NOTA_AUTH_DIR 指向同时包含可执行文件 `gotrue` 和 `migrations/` 的目录。以下两条命令各用一个终端执行，等待 ready，然后按根目录说明运行应用或测试。

```sh
NOTA_AUTH_DIR="$PWD/.local/auth-dist" node infra/native/start.mjs dev
NOTA_AUTH_DIR="$PWD/.local/auth-dist" node infra/native/start.mjs test
```

开发占用 57431–57433，测试占用 57531–57533，仅监听本机。端口冲突或检测到其他方案的本地配置时会拒绝启动。请勿同时运行 Docker 方案或共用其环境文件。

新实例首次启动时自动初始化独立数据库和本版业务表，运行配置写入被 Git 忽略的 `.local/dev.env` 或 `.local/test.env`。Ctrl+C 停止本次前台实例，保留数据。脚本不重置已有数据，不是通用迁移管理器。遇到启动失败可在本机检查 `.local/native/dev/` 或 `.local/native/test/` 下的 pg.log 和 auth.log，勿分享原始日志与凭据。
