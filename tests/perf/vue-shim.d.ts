// tsconfig.node.json, which checks everything under tests/, cannot read .vue files. A perf test
// that mounts a component declares the import here, as src/renderer/env.d.ts does for the renderer.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}
