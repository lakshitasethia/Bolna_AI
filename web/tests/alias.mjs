// Lets the tests import route handlers, which use the "@/..." path alias from
// tsconfig.json. Next resolves it when building; plain Node needs this hook.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      const src = ${JSON.stringify(new URL("../src/", import.meta.url).href)};
      export async function resolve(specifier, context, next) {
        if (specifier.startsWith("@/")) return next(src + specifier.slice(2), context);
        return next(specifier, context);
      }
    `),
);
