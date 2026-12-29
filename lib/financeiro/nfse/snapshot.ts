import { createHash } from "node:crypto"
import { nationalAddressSchema } from "./types"

export function fiscalFingerprint(source: unknown, address: unknown, config: unknown, certificate: string) {
  // Preparation hashes the schema-parsed address. JSONB does not preserve its
  // property order; parse it again on retrieval to reproduce the same snapshot.
  // Keep the original serialization so already prepared DPS remain compatible.
  const normalizedAddress = nationalAddressSchema.parse(address)
  const snapshot = config as { config?: { environment?: string; productionReferenceKey?: string } } | null
  if (snapshot?.config?.environment === "homologacao" && snapshot.config.productionReferenceKey === "") {
    const { productionReferenceKey: _reference, ...legacy } = snapshot.config
    config = { ...snapshot, config: legacy }
  }
  return createHash("sha256").update(JSON.stringify({ source, address: normalizedAddress, config, certificate })).digest("hex")
}
