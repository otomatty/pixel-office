import { resolve } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite-plus'

// Keep local Worker discovery inside this checkout, even with a read-only home.
process.env.CLOUDFLARE_DEV_REGISTRY_PATH ??= resolve(
  '.cloudflare/dev-registry',
  String(process.pid),
)

export default defineConfig({
  define: { __OFFICE_REVISION__: JSON.stringify(process.env.GITHUB_SHA || 'local') },
  plugins: [
    cloudflare(
      process.env.PIXEL_EPHEMERAL === '1' ? { persistState: false, inspectorPort: false } : {},
    ),
  ],
  fmt: { semi: false, singleQuote: true },
})
