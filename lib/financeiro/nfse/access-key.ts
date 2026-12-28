// TSChaveNFSe from the official tiposSimples_v1.02.xsd. This also accepts
// legacy keys containing only digits; letters are allowed only in these groups.
export const NFSE_ACCESS_KEY_PATTERN = /^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/
export function validNfseAccessKey(value: unknown): value is string {
  return typeof value === "string" && NFSE_ACCESS_KEY_PATTERN.test(value)
}
