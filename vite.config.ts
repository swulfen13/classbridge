import { defineConfig, loadEnv, type Plugin } from "vite";

/** Serves api/*.ts inside `npm run dev`, so no Vercel account is needed locally. */
function localApi(): Plugin {
  return {
    name: "local-api",
    configureServer(server) {
      Object.assign(process.env, loadEnv("development", process.cwd(), ["GEMINI_", "ANTHROPIC_", "TRANSLATE_"]));
      server.middlewares.use("/api/translate", async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        try {
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const { default: handler } = await server.ssrLoadModule("/api/translate.ts");
          const body = raw ? JSON.parse(raw) : undefined;
          const response = {
            status: (s: number) => ({ json: (b: unknown) => send(s, b) }),
            setHeader: (name: string, value: string) => res.setHeader(name, value),
          };
          await handler(Object.assign(req, { body }), response);
        } catch (err) {
          console.error(err);
          send(500, { error: "failed" });
        }
      });
    },
  };
}

export default defineConfig({ plugins: [localApi()] });
