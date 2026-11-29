import { defineConfig } from "vite"
import solid from "vite-plugin-solid"
import { reviewApi } from "./src/dev/api"

export default defineConfig({
  plugins: [
    solid(),
    {
      name: "review-board-api",
      configureServer(server) {
        server.middlewares.use(reviewApi)
      },
    },
  ],
  worker: { format: "es", rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: "dist-standalone" },
  server: {
    host: "127.0.0.1",
    port: 5178,
    strictPort: true,
  },
})
