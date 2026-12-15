import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Ein einziges index.html → wird per include_bytes! in die Rust-Binary eingebettet.
export default defineConfig({ plugins: [react(), viteSingleFile()] })
