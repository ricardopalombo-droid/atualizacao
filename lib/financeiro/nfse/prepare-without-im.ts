import type { FiscalConfig, NationalAddress } from "./types"

type Preparation = { kind: "sale" | "draft"; sourceId: string; address: NationalAddress; requestId: string }
export async function prepareWithoutIm(config: FiscalConfig, nextNumber: string, preparation: Preparation, action: (body: Record<string, unknown>) => Promise<boolean>, isActive: () => boolean) {
  // Persist the choice before preparing. A failed save must never fall through
  // to a new DPS that still includes the provider's municipal registration.
  if (!await action({ action: "settings", config: { ...config, sendMunicipalRegistration: false }, nextNumber, removeCertificate: false }) || !isActive()) return false
  return action({ action: "prepare", ...preparation })
}
