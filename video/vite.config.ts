import { defineConfig } from "vite";

/** Serves the film next to the real app. Nothing reloads while a film is being rendered. */
export default defineConfig({
  root: new URL("..", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1").replaceAll("%20", " "),
  cacheDir: "node_modules/.vite-video",
  server: { port: 5186, strictPort: true, hmr: false, watch: null },
  optimizeDeps: { include: ["qrcode", "@mediapipe/tasks-vision", "@supabase/supabase-js", "zod"], entries: ["index.html", "video/film.html"] },
});
