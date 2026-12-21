import fs from "node:fs";
import path from "node:path";
import { rolldown } from "rolldown";

const outDir = path.resolve("dist-server");
fs.mkdirSync(outDir, { recursive: true });

const bundle = await rolldown({
  input: path.resolve("server/index.ts"),
  platform: "node",
  external: [
    /^node:/,
    "@alicloud/dypnsapi20170525",
    "@alicloud/openapi-core",
    "@darabonba/typescript",
    "@larksuiteoapi/node-sdk",
  ],
});

await bundle.write({
  file: path.join(outDir, "index.mjs"),
  format: "esm",
  codeSplitting: false,
  sourcemap: true,
});

await bundle.close();

const migrateBundle = await rolldown({
  input: path.resolve("server/migrate.ts"),
  platform: "node",
  external: [/^node:/],
});

await migrateBundle.write({
  file: path.join(outDir, "migrate.mjs"),
  format: "esm",
  sourcemap: true,
});

await migrateBundle.close();

console.log("Built server bundles into dist-server/index.mjs and dist-server/migrate.mjs");
