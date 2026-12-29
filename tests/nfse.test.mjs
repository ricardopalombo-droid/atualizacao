import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { resolve, dirname } from "node:path"
import { gzipSync, gunzipSync } from "node:zlib"
import { createHash } from "node:crypto"
import forge from "node-forge"
import { SignedXml } from "xml-crypto"
import { DOMParser } from "@xmldom/xmldom"
registerHooks({ resolve(s,c,next) { const local=s.startsWith(".")&&c.parentURL?.startsWith("file:")?resolve(dirname(fileURLToPath(c.parentURL)),s):null; return next(local&&existsSync(local+".ts")?pathToFileURL(local+".ts").href:s,c) } })
const certs=await import("../lib/financeiro/nfse/certificate.ts"), dps=await import("../lib/financeiro/nfse/dps.ts"), types=await import("../lib/financeiro/nfse/types.ts"), transport=await import("../lib/financeiro/nfse/transport.ts"), model=await import("../lib/financeiro/model.ts")
const document="11222333000181", recipient="52998224725"
function fixtureCertificate({expired=false,doc=document,issuer="ICP-Brasil"}={}) {
 const keys=forge.pki.rsa.generateKeyPair(2048), cert=forge.pki.createCertificate(), a=forge.asn1
 cert.publicKey=keys.publicKey;cert.serialNumber="01";cert.validity.notBefore=new Date(Date.now()-86400000*2);cert.validity.notAfter=new Date(Date.now()+(expired?-86400000:86400000*30))
 cert.setSubject([{name:"commonName",value:"TEST ONLY - NOT TRUSTED"}]);cert.setIssuer([{name:"organizationName",value:issuer}])
 const oid=a.create(a.Class.UNIVERSAL,a.Type.OID,false,a.oidToDer("2.16.76.1.3.3").getBytes())
 const val=a.create(a.Class.CONTEXT_SPECIFIC,0,true,[a.create(a.Class.UNIVERSAL,a.Type.UTF8,false,doc)])
 const san=a.create(a.Class.UNIVERSAL,a.Type.SEQUENCE,true,[a.create(a.Class.CONTEXT_SPECIFIC,0,true,[oid,val])])
 cert.setExtensions([{id:"2.5.29.17",value:a.toDer(san).getBytes()}]);cert.sign(keys.privateKey,forge.md.sha256.create())
 const p12=forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert],"test-pass",{algorithm:"3des"})
 return Buffer.from(a.toDer(p12).getBytes(),"binary")
}
const pfx=fixtureCertificate()
const {fiscalFingerprint}=await import("../lib/financeiro/nfse/snapshot.ts")
const {dpsEmissionTime}=await import("../lib/financeiro/nfse/emission-time.ts")
const {reserveFreshAttempt}=await import("../lib/financeiro/nfse/retry.ts")
const {prepareWithoutIm}=await import("../lib/financeiro/nfse/prepare-without-im.ts")
const {validNfseAccessKey}=await import("../lib/financeiro/nfse/access-key.ts")
const {planTestHistory}=await import("../lib/financeiro/nfse/test-history.ts")
const state=()=>{const s=model.emptyState("Emitente teste",document);s.company.municipalRegistration="12345";return s}
const config=()=>types.fiscalConfigSchema.parse({municipalCode:"3550308",serviceCityCode:"3550308",nationalServiceCode:"170202",specialRegime:"0",issTaxation:"1",issRetention:"1",simplesRegime:"1"})
const address={municipalCode:"3550308",postalCode:"01001000",street:"Praça & teste",number:"1",district:"Centro",complement:""}
const source={kind:"draft",id:"draft-test",recipientName:"Cliente & teste",recipientDocument:recipient,recipientEmail:"",description:"Consultoria <teste> & apoio",amount:550000,competence:"2026-12-29",serviceCode:"",municipalServiceCode:"",nbs:""}
test("limpeza de homologação é reversível, preserva dados e impede ocultar operações incertas",()=>{
 const attempts=[{id:'one',status:'authorized',updated_at:'before',summary:{address,amount:1000}},{id:'two',status:'prepared',updated_at:'before',summary:{address}}],original=structuredClone(attempts)
 const changes=planTestHistory(attempts,'archive','user','2026-12-29T10:00:00Z')
 assert.deepEqual(attempts,original);assert.equal(changes[0].summary.archivedBy,'user');assert.equal(changes[0].status,'authorized');assert.equal(changes[1].status,'superseded')
 assert.deepEqual(changes[0].summary.address,address);assert.equal(changes[0].summary.amount,1000);assert.equal(changes[0].previousUpdatedAt,'before')
 const restored=planTestHistory(changes.map(c=>({...c,updated_at:'after'})),'restore','user')
 assert.equal(restored[0].summary.archivedAt,undefined);assert.equal(restored[0].status,'authorized');assert.equal(restored[1].status,'superseded')
 for(const status of ['unknown','submitting','preparing'])assert.throws(()=>planTestHistory([{...attempts[0],status}],'archive','user'),/pendente/)
})
test("correção E0120 salva sem IM antes de preparar, preserva cadastro/certificado e não transmite",async()=>{
 const c=config(), original=structuredClone(c), preparation={kind:"draft",sourceId:"draft-test",address,requestId:"new-request"}, calls=[]
 let saved
 const ok=await prepareWithoutIm(c,"5",preparation,async body=>{
  calls.push(body)
  if(body.action==="settings")saved=types.fiscalConfigSchema.parse(JSON.parse(JSON.stringify(body.config)))
  else {
   assert.equal(saved.sendMunicipalRegistration,false)
   assert.doesNotMatch(dps.buildDps(state(),saved,source,body.address,"5").xml,/<IM>/)
  }
  return true
 },()=>true)
 assert.equal(ok,true);assert.deepEqual(c,original);assert.deepEqual(calls.map(c=>c.action),["settings","prepare"])
 assert.equal(calls[0].removeCertificate,false);assert.equal("certificate" in calls[0],false);assert.equal(calls[1].requestId,"new-request")
})
test("correção E0120 não prepara se salvar falhar ou se a empresa deixar a tela",async()=>{
 for(const [success,active] of [[false,true],[true,false]]){
  const calls=[]
  assert.equal(await prepareWithoutIm(config(),"5",{kind:"draft",sourceId:"draft-test",address,requestId:"new-request"},async body=>{calls.push(body.action);return success},()=>active),false)
  assert.deepEqual(calls,["settings"])
 }
})
test("E0120: opção de omitir IM preserva cadastro e gera DPS assinada válida no XSD",async()=>{
 const s=state(), original=structuredClone(s), c=config(), cert=certs.inspectCertificate(pfx,"test-pass",document)
 assert.equal(c.sendMunicipalRegistration,true)
 assert.match(dps.buildDps(s,c,source,address,"1").xml,/<IM>12345<\/IM>/)
 const without=dps.buildDps(s,{...c,sendMunicipalRegistration:false},source,address,"2")
 assert.doesNotMatch(without.xml,/<IM[ >]/);assert.match(without.xml,new RegExp(`<CNPJ>${document}</CNPJ>`));assert.deepEqual(s,original)
 await dps.validateDps(dps.signDps(without.xml,cert.privateKey,cert.certPem))
 s.company.municipalRegistration=""
 assert.throws(()=>dps.buildDps(s,c,source,address,"3"),/inscrição municipal/)
 assert.doesNotThrow(()=>dps.buildDps(s,{...c,sendMunicipalRegistration:false},source,address,"3"))
 const settings={config:c,company:s.company}
 assert.notEqual(fiscalFingerprint(source,address,settings,"cert"),fiscalFingerprint(source,address,{...settings,config:{...c,sendMunicipalRegistration:false}},"cert"))
})
test("horário da DPS usa Brasília, preserva o instante e trata a virada de dia",async()=>{
 for(const [instant,expected] of [["2026-12-28T23:00:36.999Z","2026-12-28T20:00:36-03:00"],["2026-12-29T01:00:00Z","2026-12-28T22:00:00-03:00"],["2027-01-01T03:00:00Z","2027-01-01T00:00:00-03:00"]]){
  const now=new Date(instant), actual=dpsEmissionTime(now)
  assert.equal(actual,expected);assert.equal(Date.parse(actual),Math.floor(now.getTime()/1000)*1000)
 }
 const cert=certs.inspectCertificate(pfx,"test-pass",document), built=dps.buildDps(state(),config(),source,address,"3",new Date("2026-12-29T01:00:00Z"))
 assert.match(built.xml,/<dhEmi>2026-12-28T22:00:00-03:00<\/dhEmi>/)
 await dps.validateDps(dps.signDps(built.xml,cert.privateKey,cert.certPem))
})
test("nova preparação substitui só rejeição definitiva; não repete pedido nem resultado incerto",async()=>{
 let current={id:"old",request_id:"old-request",status:"rejected"}, calls=0, replaced=[]
 const reserve=async()=>{calls++;return current}
 const supersede=async id=>{replaced.push(id);current={id:"new",request_id:"new-request",status:"preparing"}}
 assert.equal((await reserveFreshAttempt("new-request",reserve,supersede)).id,"new");assert.deepEqual(replaced,["old"]);assert.equal(calls,2)
 for(const status of ["rejected","unknown","submitting","authorized","prepared","preparing"]){
  current={id:"same",request_id:"same-request",status};calls=0;replaced=[]
  const request=status==="rejected"?"same-request":"different-request"
  assert.equal((await reserveFreshAttempt(request,reserve,supersede)).id,"same");assert.equal(calls,1);assert.deepEqual(replaced,[])
 }
})
test("snapshot fiscal preserva DPS já preparada após reordenação JSONB do endereço",()=>{
 const normalized=types.nationalAddressSchema.parse(address), settings={config:config(),company:state().company}, certificate="test-certificate-fingerprint"
 const legacyConfig={...settings.config};delete legacyConfig.productionReferenceKey
 const legacy=(a)=>createHash("sha256").update(JSON.stringify({source,address:a,config:{...settings,config:legacyConfig},certificate})).digest("hex")
 const stored=JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(normalized).sort(([a],[b])=>a.length-b.length||a.localeCompare(b)))))
 assert.notEqual(legacy(normalized),legacy(stored),"Reproduz o falso conflito anterior")
 assert.equal(fiscalFingerprint(source,stored,settings,certificate),legacy(normalized),"DPS existente continua válida sem trocar seu hash ou XML")
 assert.equal(fiscalFingerprint(source,stored,settings,certificate),fiscalFingerprint(source,normalized,settings,certificate))
})
test("snapshot fiscal continua bloqueando alterações reais em dados e certificado",()=>{
 const settings={config:config(),company:state().company}, certificate="test-certificate-fingerprint", expected=fiscalFingerprint(source,address,settings,certificate)
 for(const args of [
  [{...source,amount:source.amount+1},address,settings,certificate],
  [source,{...address,number:"2"},settings,certificate],
  [source,{...address,postalCode:"01001001"},settings,certificate],
  [source,address,{...settings,config:{...settings.config,series:"2"}},certificate],
  [source,address,{...settings,company:{...settings.company,municipalRegistration:"67890"}},certificate],
  [source,address,settings,"another-certificate"],
 ]) assert.notEqual(fiscalFingerprint(...args),expected)
})
test("A1: senha, CNPJ, validade e titular são conferidos sem confiar em certificado sintético",()=>{
 const c=certs.inspectCertificate(pfx,"test-pass",document);assert.equal(c.metadata.document,document);assert.match(c.metadata.name,/TEST ONLY/)
 assert.throws(()=>certs.inspectCertificate(pfx,"wrong",document),/senha/)
 assert.throws(()=>certs.inspectCertificate(pfx,"test-pass","33000167000101"),/CNPJ/)
 assert.throws(()=>certs.inspectCertificate(fixtureCertificate({expired:true}),"test-pass",document),/vencido/)
 assert.throws(()=>certs.inspectCertificate(fixtureCertificate({issuer:"UNTRUSTED"}),"test-pass",document),/ICP-Brasil/)
 assert.throws(()=>certs.inspectCertificate(Buffer.alloc(256001),"",document),/256 KB/)
})
test("A1: armazenamento cifrado vincula empresa/assinante e rejeita alteração",()=>{
 process.env.FINANCE_CERTIFICATE_KEY="test-root-key-32-characters-long-only-for-tests"
 const value={pfx:pfx.toString("base64"),password:"test-pass"}, encrypted=certs.sealCertificate(value,"workspace","tenant")
 assert.equal(encrypted.includes("test-pass"),false);assert.deepEqual(certs.openCertificate(encrypted,"workspace","tenant"),value)
 assert.throws(()=>certs.openCertificate(encrypted,"other","tenant"),/abrir/)
 assert.throws(()=>certs.openCertificate(encrypted,"workspace","other"),/abrir/)
 const parts=encrypted.split(".");parts[2]=Buffer.alloc(16).toString("base64url");assert.throws(()=>certs.openCertificate(parts.join("."),"workspace","tenant"),/abrir/)
})
test("DPS 1.02 assinada passa no XSD oficial e a assinatura verifica o conteúdo",async()=>{
 const built=dps.buildDps(state(),config(),source,address,"1"), cert=certs.inspectCertificate(pfx,"test-pass",document), xml=dps.signDps(built.xml,cert.privateKey,cert.certPem)
 assert.equal(built.id.length,45);assert.match(xml,/<tpAmb>2<\/tpAmb>/);assert.match(xml,/Consultoria &lt;teste&gt; &amp; apoio/)
 await dps.validateDps(xml)
 const node=new DOMParser().parseFromString(xml,"text/xml").getElementsByTagName("Signature")[0]
 const verifier=new SignedXml({publicCert:cert.certPem,getCertFromKeyInfo:()=>null});verifier.loadSignature(node);assert.equal(verifier.checkSignature(xml),true)
 const tampered=xml.replace("5500.00","5501.00"), second=new SignedXml({publicCert:cert.certPem,getCertFromKeyInfo:()=>null});second.loadSignature(node);assert.equal(second.checkSignature(tampered),false)
 await assert.rejects(dps.validateDps(xml.replace("<tpAmb>2</tpAmb>","<tpAmb>9</tpAmb>")),/esquema oficial/)
})
test("DPS valida ambientes, bloqueia outros regimes e IBS/CBS incompleto; valores são centavos",async()=>{
 assert.equal(types.fiscalConfigSchema.parse({...config(),environment:"producao"}).environment,"producao")
 assert.throws(()=>dps.buildDps({...state(),company:{...state().company,taxRegime:"real"}},config(),source,address,"1"),/regime normal/)
 assert.throws(()=>dps.buildDps(state(),config(),{...source,competence:"2027-01-01"},address,"1"),/IBS\/CBS/)
 assert.throws(()=>dps.buildDps(state(),config(),{...source,recipientDocument:"123"},address,"1"),/CPF\/CNPJ/)
 assert.throws(()=>dps.buildDps(state(),{...config(),issRetention:"3"},source,address,"1"),/intermediário/)
 const cert=certs.inspectCertificate(pfx,"test-pass",document), built=dps.buildDps(state(),{...config(),ibsCbsEnabled:true,ibsCbsCst:"000",ibsCbsClass:"000001",operationIndicator:"100301"},{...source,competence:"2027-01-01"},address,"2")
 await dps.validateDps(dps.signDps(built.xml,cert.privateKey,cert.certPem))
})
test("transporte: gzip e consulta sem reenvio, sem aceitar produção ou outro emitente",async()=>{
 const built=dps.buildDps(state(),config(),source,address,"1"), key="1".repeat(50), expected={dpsId:built.id,document}, credentials={pfx,password:"test-pass"}
 const xml=`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>1</nNFSe><dhProc>2026-12-29T12:00:00Z</dhProc><emit><CNPJ>${document}</CNPJ><xNome>Emitente teste</xNome></emit><valores><vLiq>5500.00</vLiq></valores>${built.xml.replace(/^<\?xml[^>]*>/,"")}</infNFSe></NFSe>`
 const data={chaveAcesso:key,nfseXmlGZipB64:gzipSync(xml).toString("base64")};let count=0
 const sent=await transport.transmitDps(built.xml,credentials,expected,async(route,c,body)=>{count++;assert.equal(route,"/nfse");assert.equal(gunzipSync(Buffer.from(body.dpsXmlGZipB64,"base64")).toString(),built.xml);return {status:201,data}})
 assert.equal(sent.status,"authorized");assert.equal(count,1)
 assert.throws(()=>transport.authorizedXml({...data,nfseXmlGZipB64:gzipSync(xml.replace("<tpAmb>2</tpAmb>","<tpAmb>1</tpAmb>")).toString("base64")},expected),/não corresponde/)
 assert.throws(()=>transport.authorizedXml(data,{...expected,document:"33000167000101"}),/não corresponde/)
 assert.equal((await transport.transmitDps(built.xml,credentials,expected,async()=>({status:500,data:{}}))).status,"unknown")
 let calls=[];const found=await transport.consultDps(credentials,expected,async(route,c,body)=>{calls.push(route);assert.equal(body,undefined);return {status:200,data:route.startsWith("/dps/")?{chaveAcesso:key}:data}})
 assert.equal(found.status,"authorized");assert.deepEqual(calls,[`/dps/${built.id}`,`/nfse/${key}`])
 await assert.rejects(transport.consultDps(credentials,expected,async()=>({status:404,data:{}})),/Não é feito reenvio/)
 await assert.rejects(transport.nationalRequest("https://example.invalid",credentials),/inválida/)
})

test("chave v1.02 alfanumérica: consulta recupera a mesma DPS por GET e permite DANFSe de homologação",async()=>{
 const {parseInvoiceXml}=await import('../lib/financeiro/invoice-import.ts'),{nationalDanfseData}=await import('../lib/financeiro/invoice-print.ts')
 const built=dps.buildDps(state(),config(),source,address,"6"),key="1".repeat(45)+"AB1Z8",expected={dpsId:built.id,document},credentials={pfx,password:"test-pass"}
 assert.equal(key.length,50);assert.equal(validNfseAccessKey(key),true);assert.equal(validNfseAccessKey("1".repeat(50)),true)
 for(const invalid of [key.toLowerCase(),key.slice(1),key+"1","A"+key.slice(1),key.slice(0,-1)+"A",key.slice(0,24)+"A"+key.slice(25),50,null])assert.equal(validNfseAccessKey(invalid),false)
 const xml=`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>6</nNFSe><dhProc>2026-12-29T12:00:00Z</dhProc><emit><CNPJ>${document}</CNPJ><xNome>Emitente teste</xNome></emit><valores><vLiq>5500.00</vLiq></valores>${built.xml.replace(/^<\?xml[^>]*>/,"")}</infNFSe></NFSe>`
 const data={chaveAcesso:key,nfseXmlGZipB64:gzipSync(xml).toString("base64")}
 assert.equal(transport.authorizedXml(data,expected).key,key)
 const calls=[]
 const result=await transport.consultDps(credentials,expected,async(route,c,body)=>{calls.push(route);assert.equal(body,undefined,"Recuperação nunca envia XML ou executa POST");return {status:200,data:route.startsWith('/dps/')?{ChaveAcesso:key}:{ChaveAcesso:key,NfseXmlGZipB64:data.nfseXmlGZipB64}}})
 assert.equal(result.status,'authorized');assert.equal(result.xml,xml);assert.deepEqual(calls,[`/dps/${built.id}`,`/nfse/${key}`])
 const print=nationalDanfseData(parseInvoiceXml(result.xml,'homologacao.xml'));assert.equal(print.key,key);assert.match(print.consultationUrl,/www\.producaorestrita\.nfse\.gov\.br/)
 assert.throws(()=>transport.authorizedXml({...data,chaveAcesso:"2".repeat(50)},expected),/não corresponde/)
})

test("consulta diferencia erro HTTP, erro singular, chave inválida e consulta sem prefixo, sem reenvio",async()=>{
 const built=dps.buildDps(state(),config(),source,address,"6"),expected={dpsId:built.id,document},credentials={pfx,password:'test-pass'}
 assert.deepEqual(transport.responseErrors({erro:{Codigo:'E9999',Descricao:'Consulta recusada'}}),['E9999: Consulta recusada'])
 await assert.rejects(transport.consultDps(credentials,expected,async()=>({status:403,data:{erro:{Codigo:'E9999',Descricao:'Consulta recusada'}}})),/HTTP 403.*E9999: Consulta recusada/)
 await assert.rejects(transport.consultDps(credentials,expected,async()=>({status:200,data:{tipoAmbiente:2,idDps:built.id}})),/HTTP 200.*tipoAmbiente, idDps/)
 let paths=[]
 await assert.rejects(transport.consultDps(credentials,expected,async(route,c,body)=>{paths.push(route);assert.equal(body,undefined);return {status:404,data:{}}}),/HTTP 404.*Não é feito reenvio/)
 assert.deepEqual(paths,[`/dps/${built.id}`,`/dps/${built.id.slice(3)}`])
 await assert.rejects(transport.consultDps(credentials,{...expected,dpsId:'invalid'},async()=>{throw new Error('Não deve consultar')}),/Identificador/)
})

const {productionReference,productionConfig}=await import('../lib/financeiro/nfse/production-reference.ts')
test('produção usa a nota própria mais recente, mantém a série e preenche os dados disponíveis',()=>{
 const make=(key,number,series,date,other={})=>model.importedInvoiceSchema.parse({id:key,externalKey:key,kind:'nfse',number:'14',dpsNumber:number,dpsSeries:series,issuedAt:date,environment:'producao',issuer:{name:'Emitente',document,municipalCode:'3550308',municipalRegistration:'123'},recipient:{name:'Tomador',document:recipient},amount:1000,description:'Serviços',details:{serviceCode:'170202',nbs:'118065300',simplesRegime:'1',specialRegime:'0',issTaxType:'1',issWithheld:'1',simplesRate:'6.00'},xml:'<NFSe><infNFSe><DPS><infDPS><cLocEmi>3550308</cLocEmi><serv><locPrest><cLocPrestacao>3554102</cLocPrestacao></locPrest></serv></infDPS></DPS></infNFSe></NFSe>',fileName:'test.xml',...other})
 const old=make('old','100','00001','2026-11-01'),latest=make('latest','27','00023','2026-12-18'),bigger=make('same-series','29','23','2026-12-17'),s=state()
 s.importedInvoices=[latest,old,bigger,make('foreign','999','9','2026-12-30',{issuer:{name:'Outro',document:'33000167000101'}}),make('test','999','9','2026-12-31',{environment:'homologacao'})]
 const original=structuredClone(s),ref=productionReference(s);assert.deepEqual(s,original)
 assert.equal(ref.key,'latest');assert.equal(ref.series,'23');assert.equal(ref.nextNumber,'30')
 const c=productionConfig(config(),ref);assert.equal(c.environment,'producao');assert.equal(c.serviceCityCode,'3554102');assert.equal(c.nbs,'118065300');assert.equal(c.totalTaxRate,'6.00');assert.equal(c.productionReferenceKey,'latest')
 assert.equal(productionConfig({...c,issRate:'2.00'},ref).issRate,'2.00')
 s.importedInvoices.push(make('ambiguous','2','2','2026-12-18'));assert.throws(()=>productionReference(s),/séries diferentes/)
 s.importedInvoices=[latest,make('missing','','','2026-12-31')];assert.throws(()=>productionReference(s),/mais recente/)
 assert.equal(productionReference(state()),null)
})
test('produção: XML com tpAmb 1, destino oficial v2 e recuperação apenas por GET; rejeita conteúdo diferente',async()=>{
 const c={...config(),environment:'producao'},built=dps.buildDps(state(),c,source,address,'28'),cert=certs.inspectCertificate(pfx,'test-pass',document)
 assert.match(built.xml,/<tpAmb>1<\/tpAmb>/);await dps.validateDps(dps.signDps(built.xml,cert.privateKey,cert.certPem))
 assert.equal(transport.nationalEndpoint('producao'),'https://sefin.nfse.gov.br/v2')
 assert.equal(transport.nationalEndpoint('homologacao'),types.HOMOLOGATION_URL)
 const key='1'.repeat(50),xml=`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>28</nNFSe><dhProc>2026-12-29T12:00:00Z</dhProc><emit><CNPJ>${document}</CNPJ><xNome>Emitente</xNome></emit><valores><vLiq>5500.00</vLiq></valores>${built.xml.replace(/^<\?xml[^>]*>/,'')}</infNFSe></NFSe>`
 const data={chaveAcesso:key,nfseXmlGZipB64:gzipSync(xml).toString('base64')},expected={dpsId:built.id,document,environment:'producao',requestXml:built.xml},credentials={pfx,password:'test-pass'}
 assert.equal(transport.authorizedXml(data,expected).number,'28')
 assert.throws(()=>transport.authorizedXml({...data,nfseXmlGZipB64:gzipSync(xml.replace('<vServ>5500.00</vServ>','<vServ>10.00</vServ>')).toString('base64')},expected),/dados diferentes/)
 assert.throws(()=>transport.authorizedXml(data,{...expected,environment:'homologacao'}),/não corresponde/)
 let posts=0;await assert.rejects(transport.transmitDps(built.xml,credentials,{...expected,environment:'homologacao'},async()=>{posts++}),/ambiente/);assert.equal(posts,0)
 const calls=[];assert.equal((await transport.consultDps(credentials,expected,async(route,c,body)=>{calls.push(route);assert.equal(body,undefined);return {status:200,data:route.startsWith('/dps/')?{chaveAcesso:key}:data}})).status,'authorized')
 assert.deepEqual(calls,[`/dps/${built.id}`,`/nfse/${key}`])
})
