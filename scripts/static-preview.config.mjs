import { ttyHeadersPlugin } from "../src/tty/assets.mjs";

export default {
  appType: "mpa",
  build: { outDir: ".vercel/output/static" },
  plugins: [ttyHeadersPlugin()],
};
