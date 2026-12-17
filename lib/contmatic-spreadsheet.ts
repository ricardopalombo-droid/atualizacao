import { readFile } from "node:fs/promises"
import path from "node:path"
import * as XLSX from "xlsx"

import type { EmployeeRecordDetail } from "@/lib/cadastro-repository"
import { requiredExportFields } from "@/lib/employee-form-config"
import ibgeMunicipalities from "@/lib/ibge-municipality-codes.json"

type CellValue = string | number | boolean | null
type RowData = Record<string, CellValue>

type IbgeMunicipality = {
  id: string
  name: string
  state: string
}

const templatePath = path.join(
  process.cwd(),
  "public",
  "modelos",
  "ModeloImportacaoFuncionarios.xlsx"
)

const dataSheetNames = [
  "DEPARTAMENTOS",
  "SETORES",
  "SECOES",
  "FUNCIONARIOS",
  "DEPENDENTES",
  "HIST_CARGOS",
  "HIST_SALARIOS",
  "HIST_RISCO",
  "HIST_HORARIO",
  "HIST_SINDICATO",
  "HIST_CATEGORIA",
  "AUTONOMOS",
  "DEPENDENTES_AUTONOMOS",
  "CLASSE_CONTRIBUICAO",
  "DEPENDENTES_HISTORICOS",
  "DEPENDENTES_AUTONOMOS_HISTORICO",
] as const

function asText(value: unknown) {
  return value === null || value === undefined ? "" : String(value).trim()
}

function onlyDigits(value: unknown) {
  return asText(value).replace(/\D/g, "")
}

function leadingCode(value: unknown, fallback = "") {
  const match = asText(value).match(/^\s*(\d+)/)
  return match?.[1] ?? fallback
}

function booleanValue(value: unknown) {
  return value === true || value === "true" || value === "1"
}

function formatDate(value: unknown) {
  const text = asText(value)
  if (!text) return ""
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return text
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : text
}

function formatCpf(value: unknown) {
  const digits = onlyDigits(value)
  if (digits.length !== 11) return digits
  return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
}

function formatPis(value: unknown) {
  const digits = onlyDigits(value)
  if (digits.length !== 11) return digits
  return digits.replace(/^(\d{3})(\d{5})(\d{2})(\d)$/, "$1.$2.$3-$4")
}

function decimalNumber(value: unknown, fallback?: number) {
  const text = asText(value)
  if (!text) return fallback ?? null
  const normalized = text.includes(",")
    ? text.replace(/\./g, "").replace(",", ".")
    : text
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : fallback ?? null
}

function integerText(value: unknown) {
  const parsed = decimalNumber(value)
  return typeof parsed === "number" ? String(Math.trunc(parsed)) : ""
}

function naturalityParts(value: unknown) {
  const text = asText(value)
  const match = text.match(/^(.*?)\s+-\s+([A-Z]{2})$/i)
  return {
    city: (match?.[1] ?? text).trim(),
    state: match?.[2]?.toUpperCase() ?? "",
  }
}

function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
}

function municipalityCode(city: string, state: string, label: string) {
  const normalizedCity = normalizeName(city)
  const normalizedState = state.trim().toUpperCase()
  if (!normalizedCity || !/^[A-Z]{2}$/.test(normalizedState)) {
    throw new Error(`Confira a cidade e a UF de ${label} antes de gerar a planilha.`)
  }

  const municipality = (ibgeMunicipalities as IbgeMunicipality[]).find(
    (item) => item.state === normalizedState && normalizeName(item.name) === normalizedCity
  )
  if (!municipality) {
    throw new Error(`Município de ${label} não localizado no IBGE: ${city} - ${normalizedState}.`)
  }
  return municipality.id
}

function contmaticRaceCode(value: unknown) {
  const code = leadingCode(value)
  return ({ "2": "1", "4": "2", "8": "3", "6": "4", "0": "5" } as Record<string, string>)[code] ?? code
}

function disabilityCode(data: Record<string, unknown>) {
  if (booleanValue(data.deficiencia_fisica)) return "1"
  if (booleanValue(data.deficiencia_visual)) return "2"
  if (booleanValue(data.deficiencia_auditiva)) return "3"
  if (booleanValue(data.deficiencia_mental)) return "4"
  if (booleanValue(data.deficiencia_intelectual)) return "5"
  return leadingCode(data.deficiencia, "0")
}

function streetType(data: Record<string, unknown>) {
  const explicit = asText(data.tipo_logradouro).toUpperCase()
  if (explicit) return explicit

  const address = normalizeName(asText(data.logradouro))
  const options: Array<[RegExp, string]> = [
    [/^avenida\b/, "AV"],
    [/^alameda\b/, "AL"],
    [/^travessa\b/, "TV"],
    [/^rodovia\b/, "ROD"],
    [/^estrada\b/, "EST"],
    [/^praca\b/, "PC"],
    [/^largo\b/, "LGO"],
    [/^rua\b/, "R"],
  ]
  return options.find(([pattern]) => pattern.test(address))?.[1] ?? "R"
}

function countryCode(value: unknown, countries: Map<string, string>, fallback = "01058") {
  const text = asText(value)
  const explicit = text.match(/^\s*(\d{5})\b/)
  if (explicit) return explicit[1]
  return countries.get(normalizeName(text)) ?? fallback
}

function countryCodesFromWorkbook(workbook: XLSX.WorkBook) {
  const rows = XLSX.utils.sheet_to_json<Array<string | number>>(workbook.Sheets.PAISES, {
    header: 1,
    defval: "",
    raw: false,
  })
  return new Map(
    rows.slice(1).map((row) => [normalizeName(asText(row[1])), asText(row[0]).padStart(5, "0")])
  )
}

function validateRecord(record: EmployeeRecordDetail) {
  const data = record.full_payload
  const missing = requiredExportFields
    .filter((field) => {
      if (
        ["ctps_numero", "ctps_serie", "ctps_uf", "ctps_data_expedicao"].includes(field.key) &&
        booleanValue(data.ctps_digital)
      ) {
        return false
      }
      return !asText(data[field.key]) && data[field.key] !== true
    })
    .map((field) => field.label)

  const employeeCode = asText(
    data.registro_funcionario || data.matricula_esocial || data.folha_ficha || data.chapa
  )
  if (!employeeCode) missing.push("Registro do funcionário")
  if (employeeCode && !/^\d{1,10}$/.test(employeeCode)) {
    throw new Error("O Registro do funcionário deve conter de 1 a 10 números.")
  }

  if (onlyDigits(data.cpf).length !== 11) missing.push("CPF completo")
  const cnh = onlyDigits(data.cnh_numero)
  if (cnh && cnh.length !== 11) missing.push("Número da CNH com 11 caracteres")

  ;(record.dependents ?? []).forEach((dependent, index) => {
    const number = index + 1
    if (!asText(dependent.relationship_name)) missing.push(`Nome do dependente ${number}`)
    if (!leadingCode(dependent.relationship_degree)) missing.push(`Grau de parentesco do dependente ${number}`)
    if (!formatDate(dependent.birth_date)) missing.push(`Data de nascimento do dependente ${number}`)
    if (onlyDigits(dependent.cpf).length !== 11) missing.push(`CPF completo do dependente ${number}`)
  })

  if (missing.length > 0) {
    throw new Error(`Preencha antes de gerar a planilha: ${Array.from(new Set(missing)).join(", ")}.`)
  }
  return employeeCode
}

function employeeRows(record: EmployeeRecordDetail, countries: Map<string, string>) {
  const data = record.full_payload
  const employeeCode = validateRecord(record)
  const admissionDate = formatDate(data.data_admissao)
  const naturality = naturalityParts(data.naturalidade)
  const addressCountryCode = countryCode(data.pais, countries)
  const birthCountryCode = countryCode(data.pais_origem, countries, addressCountryCode)
  const addressMunicipalityCode = addressCountryCode === "01058"
    ? municipalityCode(asText(data.cidade), asText(data.uf), "endereço")
    : "0"
  const birthMunicipalityCode = birthCountryCode === "01058"
    ? municipalityCode(naturality.city, naturality.state, "nascimento")
    : "0"
  const cpfDigits = onlyDigits(data.cpf)
  const digitalCtps = booleanValue(data.ctps_digital)
  const ctpsNumber = digitalCtps ? cpfDigits.slice(0, 7) : asText(data.ctps_numero)
  const ctpsSeries = digitalCtps ? cpfDigits.slice(7, 11) : asText(data.ctps_serie)
  const ctpsState = asText(data.ctps_uf) || (digitalCtps ? asText(data.uf_rg || data.uf) : "")
  const dependents = record.dependents ?? []
  const familySalaryCount = dependents.filter((item) => booleanValue(item.full_payload.familySalary)).length
  const irrfCount = dependents.filter((item) => booleanValue(item.full_payload.irrf)).length
  const weeklyHours = decimalNumber(data.horas_semanais, 0) ?? 0
  const monthlyHours = decimalNumber(data.horas_mensais, weeklyHours * 5) ?? weeklyHours * 5

  const funcionario: RowData = {
    CODIGO: employeeCode,
    NOME: asText(data.nome_completo),
    TIPO_LOGRADOURO: streetType(data),
    ENDERECO: asText(data.logradouro),
    NUMERO: integerText(data.numero),
    COMPLEMENTO: asText(data.complemento),
    BAIRRO: asText(data.bairro),
    CIDADE: asText(data.cidade),
    UF: asText(data.uf).toUpperCase(),
    COD_MUNICIPIO: addressMunicipalityCode,
    CEP: asText(data.cep),
    FONE: asText(data.telefone || data.celular),
    NOME_MAE: asText(data.nome_mae),
    NOME_PAI: asText(data.nome_pai),
    NATURALIDADE: naturality.city,
    UF_NASCIMENTO: naturality.state,
    COD_MUNICIPIO_NASCIMENTO: birthMunicipalityCode,
    DATA_NASCIMENTO: formatDate(data.data_nascimento),
    SEXO: leadingCode(data.sexo),
    ESTADO_CIVIL: leadingCode(data.estado_civil),
    TIPO_SANGUE: leadingCode(data.tipo_sanguineo),
    NUMERO_FOLHA_FICHA: integerText(data.folha_ficha),
    NUMERO_REGISTRO: employeeCode,
    NUMERO_CHAPA: asText(data.chapa),
    MATRICULA_ESOCIAL: asText(data.matricula_esocial),
    COD_DEPARTAMENTO: leadingCode(data.departamento),
    COD_SETOR: leadingCode(data.setor),
    COD_SECAO: leadingCode(data.secao),
    DEFICIENCIA: disabilityCode(data),
    RACA_COR: contmaticRaceCode(data.raca_cor),
    NACIONALIDADE: leadingCode(data.nacionalidade, "10"),
    PAIS: addressCountryCode,
    PAIS_ORIGEM: birthCountryCode,
    DATA_CHEGADA: formatDate(data.data_chegada),
    SITUACAO_CAGED: leadingCode(data.caged),
    GRAU_INSTRUCAO: leadingCode(data.grau_instrucao),
    VINCULO_EMPREGATICIO: leadingCode(data.vinculo_empregaticio),
    ALVARA_MENOR_16: booleanValue(data.alvara_menor_16) ? "1" : "0",
    FORMACAO_ACADEMICA: asText(data.formacao_academica),
    TIPO_CONTRATO: leadingCode(data.tipo_contrato),
    OPCAO_13_FERIAS: leadingCode(data.opcao_13_ferias, "0"),
    TIPO_CONTA_BANCARIA: leadingCode(data.tipo_conta),
    NUMERO_BANCO: leadingCode(data.banco),
    NUMERO_CONTA_CORRENTE: asText(data.numero_conta),
    QTDE_DEP_SALARIO_FAMILIA: String(familySalaryCount),
    QTDE_DEP_IRRF: String(irrfCount),
    DIAS_EXPERIENCIA: integerText(data.experiencia_qtde_dias),
    DIAS_PRORROGACAO: integerText(data.experiencia_qtde_dias_prorrogacao),
    DATA_TERMINO_PRORROGACAO: formatDate(data.experiencia_termino_prorrogacao || data.experiencia_termino),
    DATA_ADMISSAO: admissionDate,
    DATA_TRANSFERENCIA: formatDate(data.data_transferencia),
    DATA_EXAME_MEDICO: formatDate(data.data_exame_medico),
    VALIDADE_EXAME_MEDICO: integerText(data.validade_exame_medico),
    DATA_RESCISAO: formatDate(data.data_saida),
    COD_ADMISSAO: leadingCode(data.codigo_admissao),
    DATA_OPCAO_FGTS: admissionDate,
    NUMERO_CONTA_FGTS: asText(data.numero_conta_fgts),
    TIPO_TRIBUTACAO_SINDICATO: leadingCode(data.tipo_tributacao_sindical),
    MATRICULA_SINDICATO: asText(data.matricula_sindicato),
    TIPO_SALARIO: "1",
    COD_RISCO: leadingCode(data.grau_risco),
    COD_SINDICATO: leadingCode(data.sindicato),
    CTPS_NUMERO: ctpsNumber,
    CTPS_SERIE: ctpsSeries,
    CTPS_UF: ctpsState,
    DATA_EXPEDICAO_CTPS: digitalCtps ? "" : formatDate(data.ctps_data_expedicao),
    PIS: formatPis(data.pis),
    RG: asText(data.rg_numero),
    CPF: formatCpf(data.cpf),
    TITULO_ELEITOR: asText(data.titulo_eleitor),
    ZONA_ELEITORAL: asText(data.zona_eleitoral),
    SECAO_ELEITORAL: asText(data.secao_eleitoral),
    NUMERO_CNH: onlyDigits(data.cnh_numero),
    CATEGORIA_CNH: asText(data.categoria_cnh),
    DATA_VENCIMENTO_CNH: formatDate(data.validade_cnh),
    TIPO_DOC_MILITAR: leadingCode(data.tipo_documento_militar),
    NUMERO_DOC_MILITAR: asText(data.numero_reservista),
    CATEGORIA_DOC_MILITAR: asText(data.categoria_militar),
    NOME_CONSELHO_REGIONAL: asText(data.nome_conselho_regional),
    SIGLA_CONSELHO_REGIONAL: asText(data.sigla_conselho_regional),
    NUMERO_CONSELHO_REGIONAL: asText(data.numero_conselho_regional),
    ORGAO_EMISSOR_RG: leadingCode(data.rg_orgao_emissor),
    UF_EMISSOR_RG: asText(data.uf_rg),
    DATA_EXPEDICAO_RG: formatDate(data.rg_data_expedicao),
    DATA_CADASTRO_PIS: formatDate(data.data_cadastro_pis),
    NUMERO_RNE: asText(data.numero_rne),
    VALIDADE_RNE: formatDate(data.validade_rne),
    CTPS_ESTRANGEIRO_NUMERO: asText(data.numero_ctps_exterior),
    CTPS_ESTRANGEIRO_VALIDADE: formatDate(data.validade_ctps_exterior),
    CTPS_ESTRANGEIRO_EXPEDICAO: formatDate(data.data_expedicao_ctps_exterior),
    TIPO_VISTO: leadingCode(data.tipo_visto),
  }

  const result: Record<string, RowData[]> = {
    FUNCIONARIOS: [funcionario],
    DEPENDENTES: [],
    HIST_CARGOS: [{
      COD_FUNCIONARIO: employeeCode,
      COD_CARGO: leadingCode(data.cargo),
      DATA_ALTERACAO: admissionDate,
      MOTIVO: "ADMISSAO",
    }],
    HIST_SALARIOS: [{
      TIPO_EMPREGADO: "1",
      COD_FUNCIONARIO: employeeCode,
      DATA_ALTERACAO: admissionDate,
      DATA_REAJUSTE: admissionDate,
      FORMA_PAGAMENTO: leadingCode(data.forma_pagamento, "1"),
      REGIME_JORNADA: leadingCode(data.regime_jornada, "1"),
      TIPO_PAGAMENTO: leadingCode(data.tipo_pagamento, "1"),
      HORAS_SEMANAIS: weeklyHours,
      HORAS_MENSAIS: monthlyHours,
      VALOR: decimalNumber(data.salario, 0) ?? 0,
      DESCRICAO_SALARIO_VARIAVEL: asText(data.descricao_salario_variavel),
      AUMENTO_COMPENSAVEL: "0",
      MOTIVO: "ADMISSAO",
    }],
    HIST_RISCO: [{
      TIPO_EMPREGADO: "1",
      COD_FUNCIONARIO: employeeCode,
      DATA_INICIO: admissionDate,
      GRAU_RISCO: leadingCode(data.grau_risco),
    }],
    HIST_HORARIO: [{
      TIPO_EMPREGADO: "1",
      COD_FUNCIONARIO: employeeCode,
      DATA_INICIO: admissionDate,
      COD_HORARIO: leadingCode(data.horario),
    }],
    HIST_SINDICATO: [{
      TIPO_EMPREGADO: "1",
      COD_FUNCIONARIO: employeeCode,
      DATA_FILIACAO: admissionDate,
      COD_SINDICATO: leadingCode(data.sindicato),
    }],
    HIST_CATEGORIA: leadingCode(data.categoria_normativa) ? [{
      TIPO_EMPREGADO: "1",
      COD_FUNCIONARIO: employeeCode,
      DATA_FILIACAO: admissionDate,
      DATA_ALTERACAO: admissionDate,
      COD_CATEGORIA: leadingCode(data.categoria_normativa),
    }] : [],
    DEPENDENTES_HISTORICOS: [],
  }

  for (const dependent of dependents) {
    const payload = dependent.full_payload
    const startDate = formatDate(payload.situationStartDate) || admissionDate
    const dependentRow = {
      COD_FUNCIONARIO: employeeCode,
      NOME: asText(dependent.relationship_name),
      DATA_NASCIMENTO: formatDate(dependent.birth_date),
      PARENTESCO: leadingCode(dependent.relationship_degree),
      CPF: formatCpf(dependent.cpf),
      DATA_INICIO: startDate,
      NATURALIDADE: naturalityParts(payload.naturality).city,
      CARTORIO: asText(payload.registryOffice),
      REGISTRO: asText(payload.registryNumber),
      LIVRO: asText(payload.bookNumber),
      FOLHA: integerText(payload.sheetNumber),
      DATA_ENTREGA_REGISTRO: formatDate(dependent.registry_delivery_date),
      TIPO_EMPREGADO: "1",
    }
    result.DEPENDENTES.push(dependentRow)
    result.DEPENDENTES_HISTORICOS.push({
      COD_FUNCIONARIO: employeeCode,
      CPF: formatCpf(dependent.cpf),
      DATA_INICIO: startDate,
      PARENTESCO: leadingCode(dependent.relationship_degree),
      TIPO_EMPREGADO: "1",
    })
  }

  return { employeeCode, rows: result }
}

function replaceSheetRows(workbook: XLSX.WorkBook, sheetName: string, rows: RowData[]) {
  const existing = workbook.Sheets[sheetName]
  if (!existing) throw new Error(`A aba ${sheetName} não foi encontrada no modelo da Contmatic.`)

  const currentRows = XLSX.utils.sheet_to_json<CellValue[]>(existing, {
    header: 1,
    defval: "",
    raw: true,
  })
  const headers = (currentRows[0] ?? []).map((value) => asText(value))
  const matrix = [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ""))]
  const replacement = XLSX.utils.aoa_to_sheet(matrix)
  replacement["!cols"] = existing["!cols"]
  replacement["!autofilter"] = existing["!autofilter"]

  for (let column = 0; column < headers.length; column += 1) {
    const oldHeader = existing[XLSX.utils.encode_cell({ r: 0, c: column })]
    const newHeader = replacement[XLSX.utils.encode_cell({ r: 0, c: column })]
    if (oldHeader?.s && newHeader) newHeader.s = oldHeader.s
    const example = existing[XLSX.utils.encode_cell({ r: 1, c: column })]
    for (let row = 1; row < matrix.length; row += 1) {
      const cell = replacement[XLSX.utils.encode_cell({ r: row, c: column })]
      if (example?.s && cell) cell.s = example.s
    }
  }

  workbook.Sheets[sheetName] = replacement
}

function validateUniqueEmployeeCodes(codes: string[]) {
  const duplicates = codes.filter((code, index) => codes.indexOf(code) !== index)
  if (duplicates.length > 0) {
    throw new Error(
      `Existem Registros de funcionário repetidos no lote: ${Array.from(new Set(duplicates)).join(", ")}.`
    )
  }
}

export type ContmaticSpreadsheet = {
  bytes: Uint8Array
  fileName: string
  employeeCodes: string[]
}

export async function buildContmaticSpreadsheet(
  records: EmployeeRecordDetail[],
  companyAlias?: string | null
): Promise<ContmaticSpreadsheet> {
  if (records.length === 0) throw new Error("Selecione ao menos um funcionário para gerar a planilha.")
  if (records.length > 50) throw new Error("Gere no máximo 50 funcionários por planilha.")

  const template = await readFile(templatePath)
  const workbook = XLSX.read(template, { type: "buffer", cellStyles: true })
  const countries = countryCodesFromWorkbook(workbook)
  const combinedRows: Record<string, RowData[]> = {}
  const employeeCodes: string[] = []

  for (const record of records) {
    const built = employeeRows(record, countries)
    employeeCodes.push(built.employeeCode)
    for (const [sheetName, rows] of Object.entries(built.rows)) {
      combinedRows[sheetName] = [...(combinedRows[sheetName] ?? []), ...rows]
    }
  }
  validateUniqueEmployeeCodes(employeeCodes)

  for (const sheetName of dataSheetNames) {
    replaceSheetRows(workbook, sheetName, combinedRows[sheetName] ?? [])
  }

  const safeAlias = asText(companyAlias).replace(/[^a-zA-Z0-9_-]/g, "_") || "empresa"
  const output = XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
    cellStyles: true,
    compression: true,
  }) as Buffer

  return {
    bytes: new Uint8Array(output),
    fileName: `Importacao_Funcionarios_${safeAlias}.xlsx`,
    employeeCodes,
  }
}
