import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const dirname = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // packages/ の TypeScript をそのまま読み込む（ビルド済みの JS は置いていない）
  transpilePackages: ["@research-desk/candidates", "@research-desk/jobs", "@research-desk/settings", "@research-desk/shared", "@research-desk/papers", "@research-desk/news", "@research-desk/sns"],
  // SNS の分析（graphology）はサーバー側だけで使う。束ねずに Node から読む
  serverExternalPackages: ["graphology", "graphology-communities-louvain", "graphology-metrics"],
  // データは app/ の外（RESEARCH_DESK_DATA）にあり、Server Component から fs で読む
  outputFileTracingRoot: path.resolve(dirname, ".."),
  // 文献庫の取り込みで RIS・BibTeX のファイルを送る（Zotero の書き出しは 1MB を超えることがある）
  experimental: { serverActions: { bodySizeLimit: "20mb" } },
  webpack(config) {
    // packages/ は Node/Bun の ESM 規約で拡張子 .js のまま .ts を import している（例: `./paths.js` → paths.ts）
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
