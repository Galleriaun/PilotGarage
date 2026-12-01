/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** vite.config.ts `define` — commit SHA (7) ya da 'dev', ve build zamanı (ISO). */
declare const __APP_VERSION__: string
declare const __BUILD_TIME__: string
