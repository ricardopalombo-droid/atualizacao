import path from "path"
import { fileURLToPath } from "url"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas", "xmllint-wasm"],
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  turbopack: {
    root: __dirname,
  },
  outputFileTracingIncludes: {
    "/api/financeiro/nfse": ["./lib/financeiro/nfse/xsd/**/*", "./node_modules/xmllint-wasm/**/*"],
    "/api/financeiro/extrato-pdf": ["./node_modules/@napi-rs/canvas*/**/*"],
    "/api/cadastros/phoenix": ["./public/modelos/ModeloImportacaoFuncionarios.xlsx"],
  },
}

export default nextConfig
