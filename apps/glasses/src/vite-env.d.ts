/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_GLAYR_WS?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
