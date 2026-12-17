import {
  FileSpreadsheet,
  Landmark,
  Building2,
  MessageCircle,
  Mail,
  Receipt,
  Users,
  FileText,
  Calculator,
  Files,
} from "lucide-react"

export type StatusProduto = "disponivel" | "em_breve"

export type ProdutoSite = {
  nome: string
  preco: number | null
  ref: string
  descricao: string
  icone: React.ComponentType<{ size?: number }>
  status: StatusProduto
}

export const PRODUTOS: ProdutoSite[] = [
  {
    nome: "Admissão digital de funcionários",
    preco: null,
    ref: "funcionarios-001",
    descricao:
      "Envie um link para o funcionário preencher seus dados e anexar documentos on-line. O DP confere, complementa o cadastro e gera a planilha pronta para importação no Contmatic.",
    icone: Users,
    status: "disponivel",
  },
  {
    nome: "PalSys Auditor Integrado",
    preco: 5,
    ref: "auditor-integrado-credits",
    descricao:
      "Audita Folha, Fiscal, impostos e Contabilidade por empresa e competência. Cada crédito custa R$ 5,00; competências já liberadas podem ser reprocessadas sem novo consumo.",
    icone: Calculator,
    status: "disponivel",
  },
  {
    nome: "Automação DRE + Geração R-4000",
    preco: 89.9,
    ref: "dre-001",
    descricao:
      "Automatize a geração da DRE e da Reinf R-4000, eliminando processos manuais e ganhando produtividade.",
    icone: FileSpreadsheet,
    status: "disponivel",
  },
  {
    nome: "Importação guia rápida - FGTS Digital",
    preco: 49.9,
    ref: "fgts-001",
    descricao:
      "Agilize a importação das guias no FGTS Digital com mais praticidade no dia a dia. Uma alternativa para escritórios que buscam mais rapidez e produtividade sem depender do Integra Contador da RFB.",
    icone: Landmark,
    status: "disponivel",
  },
  {
    nome: "PalSys Conversor de Ponto Eletrônico",
    preco: 119.9,
    ref: "conversor-ponto-001",
    descricao:
      "Transforme arquivos de ponto eletrônico e resumos de folha em um TXT pronto para importar os eventos mensais no Contmatic. Relacione funcionários e eventos, revise pendências e gere o arquivo com segurança e agilidade.",
    icone: FileSpreadsheet,
    status: "disponivel",
  },
  {
    nome: "PalSys - Consulta DCTFWeb - Integra Contador",
    preco: 39.9,
    ref: "dctfweb-integra-001",
    descricao:
      "Faz a busca da declaração, do recibo e da guia da DCTFWeb usando o Integra Contador da RFB, com mais agilidade e organização na rotina do escritório.",
    icone: Building2,
    status: "disponivel",
  },
  {
    nome: "Envio Automático de Documentos por WhatsApp",
    preco: 49.9,
    ref: "whats-001",
    descricao:
      "Acompanha a pasta configurada, reconhece automaticamente o PDF disponível e envia o arquivo ao contato cadastrado pelo WhatsApp. Uma alternativa prática para escritórios que querem automatizar envios sem depender da API oficial do WhatsApp.",
    icone: MessageCircle,
    status: "disponivel",
  },
  {
    nome: "Envio Automático de Documentos por E-mail",
    preco: 49.9,
    ref: "email-001",
    descricao:
      "Organize o envio de documentos com mais agilidade: o sistema localiza os PDFs na pasta definida, identifica o destinatário e dispara o arquivo por e-mail para o contato cadastrado, reduzindo trabalho manual na rotina do escritório.",
    icone: Mail,
    status: "disponivel",
  },
  {
    nome: "PalSys Central de documentos",
    preco: 149.9,
    ref: "central-documentos-001",
    descricao:
      "Organize seus documentos em pastas no Google Drive e automatize os envios pelo WhatsApp, mantendo o computador livre para o trabalho.",
    icone: Files,
    status: "disponivel",
  },
  {
    nome: "PalSys Documentos Fiscais",
    preco: 299,
    ref: "buscador-xml-001",
    descricao:
      "Automatize a consulta, o download e a organização de NF-e, NFC-e, CT-e e NFS-e em escritórios contábeis, com empresas e certificados A1 centralizados, buscas diárias, XMLs organizados por empresa, período e tipo, importação de acervos e controle de NSU. Valor para escritórios contábeis, sem limite de CNPJ. Para empresas, contratação sob consulta.",
    icone: FileText,
    status: "disponivel",
  },
  {
    nome: "Leitura de Extratos e geração de lançamentos",
    preco: 59.9,
    ref: "extratos-001",
    descricao:
      "Transforme informações de extratos em lançamentos com mais velocidade e menos retrabalho.",
    icone: Receipt,
    status: "em_breve",
  },
  {
    nome: "PalSys PDF Printer",
    preco: 39.9,
    ref: "pdf-monitor-001",
    descricao:
      "Capture relatórios impressos pelo Contmatic usando a impressora própria da PalSys, identifique empresa, tipo de relatório e competência, e salve os PDFs renomeados na pasta definida pelo escritório.",
    icone: FileText,
    status: "disponivel",
  },
  {
    nome: "Consolida Impostos",
    preco: 29.9,
    ref: "consolida-impostos-001",
    descricao:
      "Automatiza a geração e a consolidação de relatórios fiscais da Contmatic G5 em planilhas e PDFs, com mais organização, agilidade e menos trabalho manual.",
    icone: Calculator,
    status: "disponivel",
  },
  {
    nome: "Consolidador de Folhas",
    preco: 29.9,
    ref: "consolidador-folhas-001",
    descricao:
      "Consolida relatórios de folha em PDF, somando eventos e encargos entre competências, com geração organizada em PDF e Excel.",
    icone: Files,
    status: "disponivel",
  },
]
