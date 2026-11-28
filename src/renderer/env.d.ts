/// <reference types="vite/client" />

// Plain tsc and typescript-eslint cannot read .vue files, so give them a stand-in type. vue-tsc
// resolves the real component types and never uses this.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}
