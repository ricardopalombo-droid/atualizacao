import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, X509Certificate } from "node:crypto"
import forge from "node-forge"
import { NfseError } from "./types"

function key() {
  const root = process.env.FINANCE_CERTIFICATE_KEY || process.env.APP_SESSION_SECRET
  if (!root || root.length < 32) throw new NfseError("O armazenamento seguro de certificados ainda não está configurado no servidor.", 503)
  return Buffer.from(hkdfSync("sha256", root, "PalSys", "nfse-a1-certificate-v1", 32))
}
export function certificateStorageReady() { try { key(); return true } catch { return false } }
export function sealCertificate(value: { pfx: string; password: string }, workspace: string, tenant: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv)
  cipher.setAAD(Buffer.from(`${tenant}:${workspace}`))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()])
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".")
}
export function openCertificate(value: string, workspace: string, tenant: string): { pfx: string; password: string } {
  try {
    const [v, iv, tag, data] = value.split(".")
    if (v !== "v1") throw new Error("version")
    const cipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"))
    cipher.setAAD(Buffer.from(`${tenant}:${workspace}`)); cipher.setAuthTag(Buffer.from(tag, "base64url"))
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(data, "base64url")), cipher.final()]).toString("utf8"))
  } catch { throw new NfseError("Não foi possível abrir o certificado. Reenvie o A1 pelo cadastro seguro.", 503) }
}
function cnpjFromCertificate(cert: forge.pki.Certificate) {
  const extension = cert.getExtension("subjectAltName") as { value?: string } | null
  if (!extension?.value) return ""
  const root = forge.asn1.fromDer(extension.value)
  let found = ""
  function visit(node: forge.asn1.Asn1) {
    if (!Array.isArray(node.value)) return
    const first = node.value[0]
    if (first?.type === forge.asn1.Type.OID && typeof first.value === "string" && forge.asn1.derToOid(first.value) === "2.16.76.1.3.3") {
      function read(n: forge.asn1.Asn1): string { return Array.isArray(n.value) ? n.value.map(read).join("") : n.value }
      const text = node.value.slice(1).map(read).join("")
      if (/^\d{14}$/.test(text)) found = text
    }
    node.value.forEach(visit)
  }
  visit(root); return found
}
export function inspectCertificate(pfx: Buffer, password: string, companyDocument: string, now = Date.now()) {
  if (!pfx.length || pfx.length > 256000 || password.length > 500) throw new NfseError("Envie um certificado A1 .pfx ou .p12 de até 256 KB.")
  let p12: forge.pkcs12.Pkcs12Pfx
  try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), true, password) }
  catch { throw new NfseError("Não foi possível abrir o A1. Confira o arquivo e a senha.") }
  const keys = [...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []), ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [])].filter(b => b.key)
  if (keys.length !== 1) throw new NfseError("O arquivo deve conter uma única chave privada RSA do certificado A1.")
  const privateKey = keys[0].key as forge.pki.rsa.PrivateKey
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).map(b => b.cert).filter((c): c is forge.pki.Certificate => !!c)
  const cert = certs.find(c => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(privateKey.n) && (c.publicKey as forge.pki.rsa.PublicKey).e?.equals(privateKey.e))
  if (!cert) throw new NfseError("A chave privada não corresponde ao certificado do arquivo.")
  if (cert.validity.notBefore.getTime() > now || cert.validity.notAfter.getTime() <= now) throw new NfseError("O certificado está vencido ou ainda não é válido.")
  const cnpj = cnpjFromCertificate(cert), document = companyDocument.replace(/\D/g, "")
  if (!cnpj || cnpj.slice(0, 8) !== document.slice(0, 8)) throw new NfseError("Nesta etapa, utilize e-CNPJ A1 do próprio emitente ou da mesma raiz de CNPJ. Procuração/e-CPF ainda não habilitados.")
  if (cert.issuer.getField("O")?.value !== "ICP-Brasil") throw new NfseError("Utilize um certificado e-CNPJ emitido na ICP-Brasil.")
  const certPem = forge.pki.certificateToPem(cert), x509 = new X509Certificate(certPem)
  return { privateKey: forge.pki.privateKeyToPem(privateKey), certPem, metadata: { document: cnpj, name: String(cert.subject.getField("CN")?.value || "Certificado A1").slice(0, 200), validFrom: cert.validity.notBefore.toISOString(), validUntil: cert.validity.notAfter.toISOString(), fingerprint: x509.fingerprint256 } }
}
