"""Refresh public fiscal reference lists from the official NFS-e Annex B. Requires openpyxl."""
import io, json, re, urllib.request
from pathlib import Path
import openpyxl
SOURCE = "https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx"
book = openpyxl.load_workbook(io.BytesIO(urllib.request.urlopen(SOURCE + "/@@download/file").read()), data_only=True)
services, lc116, nbs = [], [], []
for code, item, subitem, branch, description in list(book["LISTA.SERV.NAC."].values)[1:]:
    if not description or not item or not subitem: continue
    lc = f"{int(item):02d}.{int(subitem):02d}"
    if not code and int(branch or 0) == 0: lc116.append({"code": lc, "label": description.strip()})
    if code: services.append({"code": str(int(code)).zfill(6), "label": description.strip(), "lc116": lc})
for code, description in list(book["LISTA.NBS_v2.0"].values)[1:]:
    digits = re.sub(r"\D", "", str(code or ""))
    if len(digits) == 9 and description: nbs.append({"code": digits, "label": description.strip()})
assert len(services)>300 and len(lc116)>150 and len(nbs)>500
assert any(r["code"] == "170202" and r["lc116"] == "17.02" for r in services)
assert any(r["code"] == "118065300" for r in nbs)
output={"source": SOURCE,"version":"Anexo B v1.01 — 22/01/2026; NBS 2.0", "services":services,"lc116":lc116,"nbs":nbs}
Path(__file__).resolve().parents[1].joinpath("public/fiscal/catalogos-servicos.json").write_text(json.dumps(output,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf8")
print({key:len(output[key]) for key in ("services","lc116","nbs")})
