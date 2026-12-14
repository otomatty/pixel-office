import { bindings, defineConfig, exports } from 'cf/config'
import * as entrypoint from './server/index.ts' with { type: 'cf-worker' }

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === 'staging' ? 'pixel-office-staging' : 'pixel-office',
    compatibilityDate: '2026-12-08',
    entrypoint,
    assets: { runWorkerFirst: ['/api/*'] },
    exports: { Office: exports.durableObject({ storage: 'sqlite' }) },
    env:
      mode === 'development'
        ? { LOCAL_DEMO: bindings.text('enabled') }
        : {
            GOOGLE_CLIENT_ID: bindings.secret(),
            GOOGLE_CLIENT_SECRET: bindings.secret(),
            ADMIN_EMAIL: bindings.secret(),
            ICE_SERVERS: bindings.secret(),
            ...(mode === 'staging'
              ? { TURN_KEY_ID: bindings.secret(), TURN_KEY_API_TOKEN: bindings.secret() }
              : {}),
          },
  },
}))
