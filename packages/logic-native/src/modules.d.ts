/** Files that the bundler (Vite) serves and gives the URL of. */
declare module '*.wasm?url' {
  const url: string;
  export default url;
}
