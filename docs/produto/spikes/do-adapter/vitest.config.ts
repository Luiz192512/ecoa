// Same stand-ins as the repo's vitest.config.ts, but only the spike's collector runs.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const standIn = (name: string) => ({ find: new RegExp(`^\\./${name}$`), replacement: `${repo}test/${name}.ts` });
export default defineConfig({
  root: repo,
  resolve: { alias: [standIn("brand"), standIn("prompt"), standIn("knowledge")] },
  test: { include: ["docs/produto/spikes/do-adapter/collect-sql.spike.ts"] },
});
