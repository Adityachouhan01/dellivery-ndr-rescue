import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwind()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ["recharts"],
          framework: ["react", "react-dom", "react/jsx-runtime"],
          scales: ["victory-vendor/d3-scale", "victory-vendor/d3-shape"],
        },
      },
    },
  },
  server: {
    watch: { ignored: ["**/work/**", "**/client-resources/**"] },
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,jsonl}",
        "**/.git/**",
        "**/client-resources/**",
        "**/dellivery-phase-1-docs/**",
        "**/work/**",
        "**/server/**",
        "**/dist-api/**",
      ],
    },
    host: "127.0.0.1",
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:" + (loadEnv(mode, ".", "PORT").PORT || 4100),
    },
  },
}));
