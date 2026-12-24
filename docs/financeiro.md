# PalSys Financeiro — primeira versão

Integrado ao mesmo aplicativo Next.js e ao projeto Vercel `atualizacao`. Rota principal `/financeiro`; `/fianceiro` redireciona para a grafia escolhida. Demonstração em `/financeiro/demonstracao`.

## Disponível

- Identidade visual própria azul/amarelo, navegação responsiva e painel financeiro.
- Acesso pelo login existente da PalSys, com retorno ao financeiro e atalho no painel.
- Empresas por assinante; cada empresa tem seus próprios registros.
- Busca por CNPJ no cadastro e na edição da empresa: razão social, endereço, município/UF e contatos disponíveis. Consulta BrasilAPI e, em caso de falha, tenta CNPJá v2 pública automaticamente, com prazo de 5 segundos por fonte e sem cache de respostas externas. A consulta exige login, valida os dígitos do CNPJ numérico e permite preenchimento manual se os serviços não responderem. Os dados ficam editáveis e só são gravados ao salvar. Regime tributário, inscrição municipal e ISS continuam sob revisão manual. A consulta desta versão atende somente CNPJ numérico. As fontes públicas podem ter limites de uso e atraso na inclusão de empresas recém-abertas; não há garantia de disponibilidade. Documentação da alternativa: https://cnpja.com/docs/api/public-access.
- Clientes e fornecedores, serviços, produtos básicos, vendedores, categorias/subcategorias, centros de custo e contas financeiras.
- Contas a pagar/receber, repetições mensais em lote e classificação por categoria/centro de custo.
- Baixas parciais, quitação, estorno e saldos de bancos/caixa calculados a partir das baixas.
- Recorrências com início/término e geração manual por competência, sem repetir a mesma competência.
- Vendas com itens, descontos, parcelas e geração de recebíveis na confirmação.
- Preparação de vendas de serviço, sem apresentar o rascunho como nota autorizada.
- Menu Importações: XMLs/ZIP de NF-e e NFS-e com prévia, histórico por empresa e cadastro opcional dos clientes/fornecedores do XML. Preserva cadastro existente e completa apenas campos vazios; contatos com CPF/CNPJ igual não são duplicados. A opção “Gerar contas a receber” vem marcada por padrão: gera recebíveis para notas próprias em produção, pelo líquido quando disponível e com vencimento revisável. Notas recebidas/de homologação não geram recebíveis.
- Extratos OFX/OFC, XLS/XLSX/CSV com mapeamento de colunas e PDF textual com leitura inicial de linhas/data/valor e agrupamento diário do Nubank. Prévia editável e confirmação por conta bancária antes de enviar os movimentos à conciliação.
- Deduplicação por FITID/conta; na ausência de identificador, usa conteúdo normalizado e ocorrência. Ao trocar de formato, um mesmo movimento pode ter identificadores diferentes e deve ser revisado. A importação não gera baixas; a conciliação vincula um lançamento aberto ou uma baixa já registrada (sem duplicar o pagamento). Desvincular mantém a baixa.
- Notas importadas aparecem nas relações e permitem baixar o XML original. NFS-e nacional com chave válida possui impressão no modelo DANFSe Padrão v2.1 (NT 008, retificação 1.03.01), logo oficial e QR Code de consulta nacional. NF-e e layouts municipais sem os dados nacionais continuam com espelho de conferência.
- Referência da maior DPS por série encontrada em XMLs de NFS-e de emissão própria em produção. Não define a próxima DPS nem presume que o histórico importado está completo.
- Relatórios básicos: contas a pagar, contas a receber, cadastros de pessoas e notas emitidas. CSV de contas/pessoas e impressão/PDF.
- Alterações protegidas por versão para evitar sobrescrita concorrente; trilha de auditoria por comando e identificador de requisição.

## Instalação do armazenamento

1. No projeto Supabase já usado pelo site, executar `supabase/migrations/20261223_financeiro.sql` pelo SQL Editor.
2. Reutilizar as variáveis da Vercel `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `APP_SESSION_SECRET`. Nenhuma chave é enviada ao navegador.
3. Entrar em `/financeiro` com um acesso empresarial existente da PalSys e cadastrar a primeira empresa.
4. Para o cliente de um escritório, preencher `client_id` em `finance_workspaces` com o identificador em `clients` já usado pelo cadastro da PalSys. O `tenant_key` deve ser o mesmo do escritório (`subscriber:<subscriberId>`). Esse vínculo ainda é administrativo; não há botão para compartilhar empresas indiscriminadamente.

As tabelas têm RLS habilitado e não possuem acesso por `anon`/`authenticated`; as operações passam pela API do servidor que verifica sessão e escopo do assinante/cliente. A função de gravação só pode ser executada por `service_role`.

Um administrador PalSys usa seu próprio espaço (`user:palsys-admin`); ele não recebe acesso automático aos dados financeiros de todos os assinantes. Perfis `event_user` não acessam o financeiro.

## Limites da primeira versão

- A NFS-e ainda **não é transmitida**: faltam o fornecedor/adaptador fiscal, a gestão do certificado A1 e a homologação. Nenhum número fiscal, XML ou autorização é inventado. A relação exibe o histórico importado por XML; não representa emissão feita pelo PalSys nem consulta a situação fiscal atual.
- A emissão de NF-e de produtos e cancelamento/substituição fiscal ainda não estão implementados. A importação aceita NFS-e nacional, ABRASF básico e NF-e; DPS isolada, eventos e alguns layouts municipais específicos são recusados com aviso. XMLs não têm assinatura ou autorização verificadas e não são consultados na Fazenda.
- OCR de despesas e de PDFs bancários digitalizados, códigos fiscais oficiais com pesquisa e automação de contratos de venda ainda precisam de integração. PDFs protegidos, sem texto selecionável ou com layout diferente podem ser recusados; valores sem direção identificada exigem edição/seleção na prévia. A amostra real do Nubank de novembro/2026 foi validada localmente, incluindo cabeçalho, continuação entre páginas e totais; outros layouts ainda podem exigir revisão. Hoje as recorrências geram contas, não notas/vendas automaticamente.
- O catálogo de produtos tem quantidade inicial, mas ainda não movimenta estoque. Fotos, dimensões e classificação tributária completa de mercadorias ficam para a próxima etapa.
- A autenticação reutiliza o site e adiciona autenticador obrigatório nas contas exclusivas do Financeiro; não adiciona cobrança/planos próprios do financeiro. A gestão de assinantes permanece no painel existente.
- O DANFSe implementa o modelo Padrão (Anexo I); o Anexo II, DANFSe Especial, não está implementado. O documento representa o XML importado e não comprova a situação atual da nota. Eventos de cancelamento/substituição ainda não são consultados/importados automaticamente. Campos ausentes no XML ficam com traço; dados do cadastro atual não são acrescentados ao histórico fiscal. Impressão no navegador: A4, escala 100%, sem cabeçalhos/rodapés; Arial e Microsoft Sans Serif instaladas no equipamento são necessárias para reproduzir as fontes prescritas.
- A listagem de empresas carrega a primeira ao entrar. Cadastros limitados por esquema para controlar o tamanho das requisições. A persistência usa um documento JSON por empresa com controle de versão; para alto volume, migrar gradualmente para tabelas transacionais por entidade.
- A demonstração armazena dados fictícios no `localStorage`; o modo real utiliza exclusivamente o servidor/Supabase e nunca recorre ao armazenamento local em caso de erro.

## Fora do escopo solicitado

Sem menu Contabilidade, plano de contas, exportação contábil, DRE, dashboard consultivo, botão de sincronização ou aviso de última sincronização.

## Verificação

- `npm run test:financeiro` (Node.js 24): testes de cálculos, parcelas, baixas, estornos, recorrências, vínculos e conciliação.
- `npm run build`: compilação do aplicativo e das rotas novas.
- O projeto já configura `typescript.ignoreBuildErrors: true`. Verificar separadamente os novos arquivos com `tsc`; a checagem global também revela erros preexistentes em e-mails, arquivos de entregas antigas e outros módulos.
- No navegador: criar lançamento de demonstração, baixar parcialmente, conferir saldo, recarregar e validar responsividade. Sem executar pagamentos bancários nem transmitir notas reais.

## Publicação

O código pode ser enviado ao repositório `ricardopalombo-droid/atualizacao`, cuja branch principal já está ligada à Vercel. A publicação do código não executa a migração do banco automaticamente. Os caminhos financeiros exigem login; a demonstração usa apenas dados fictícios.

## Limites e verificação das importações

- Extrato: até 3 MB, 2.000 movimentos por confirmação e PDF de até 40 páginas. Planilhas: primeira aba, até 60 colunas; outras abas devem ser exportadas separadamente. O formato OFX é preferível ao PDF. Valores positivos são entradas e negativos são saídas. Saldos e totais identificados não são importados como movimentos.
- XML/ZIP: até 50 XMLs por lote, 200 KB por XML e 600 KB descompactados. Arquivos que não correspondem à empresa selecionada são recusados. Erros individuais são apresentados na prévia; a gravação dos selecionados é transacional. Lotes de comandos maiores que o limite da API devem ser divididos. O XML permanece no estado da empresa; não há upload dos exemplos do usuário para o repositório.
- Banco: o estado JSON usa os mesmos `finance_workspaces`/`finance_audit`, sem migração adicional. O novo campo `importedInvoices` tem padrão vazio para estados anteriores.
- A API de extração de PDF exige sessão e acesso à empresa, não usa IA nem transmite extratos a serviços de terceiros. OFX/planilhas/XML são lidos no navegador e gravados apenas após confirmação. O ambiente de demonstração não utiliza a API autenticada para PDFs.
- Testes: parser OFX/OFC, CSV com aspas, XLS/XLSX, texto representativo de PDF Nubank, centavos/sinais, repetição, conciliação de baixa existente, isolamento de empresa, XML nacional, tomador, maior DPS por série, campos ausentes e impressão sem HTML executável.
- Amostras fornecidas: notas 13/14, DPS 26/27, série 23, reconhecidas por validação local. Ambos os XMLs geram um único cadastro de tomador por CPF/CNPJ. Os XMLs não contêm endereço do tomador ou inscrição municipal do emitente, embora esses dados apareçam nos PDFs de referência.
- Referência oficial para continuidade do DANFSe: [NT 008 v1.03, publicada em dezembro de 2026](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-008-se-cgnfse-danfse-v1-03.pdf). A notícia de maio menciona um prazo anterior; a versão 1.03 registra a suspensão da API em 03/08/2026. A NT 005 trata de mudanças no XML RTC e não substitui a especificação de impressão.

## DANFSe Padrão v2.1

- Referência: [NT 008, retificação 1.03.01 de 15/12/2026](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-008-se-cgnfse-danfse-20261215-v-1-03-01.pdf), Anexo I. Usa A4 retrato, margem de 1,5 mm, borda de 1 pt, divisórias de 0,5 pt, sombreamento de 5%, títulos Arial e conteúdo Microsoft Sans Serif, fontes e corpo conforme itens 2.4 a 2.4.4. O canhoto opcional foi suprimido para ampliar as informações complementares.
- Logo oficial do portal e tabela de 5.571 municípios do IBGE incluídas como arquivos estáticos. A visualização não envia a nota a geradores externos ou ao IBGE. O QR Code é gerado localmente com correção M, área de silêncio e tamanho de 20 mm; aponta para `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=` com os 50 caracteres da chave do XML.
- Releitura do XML ao imprimir para aproveitar campos que não existiam no importador anterior. Blocos de prestador, tomador, destinatário, intermediário, serviço, ISSQN, federais, IBS/CBS, Simples, totais e informações complementares, com supressões permitidas. Total de ajustes ISSQN usa `vAjusteBCISSQN + vCalcAjusteBCISSQN`, conforme a retificação de dezembro. Soma monetária com centavos inteiros `BigInt`.
- Dados ausentes não são estimados: base de cálculo, inscrição municipal e endereço do tomador só constam quando disponíveis no XML. Municípios e UF são traduzidos por códigos da tabela IBGE. Ambiente gerador é lido de `ambGer`, não é fixado em 1.
- Homologação contém aviso vermelho. O código `cStat=102` é decisão judicial, não cancelamento. Marcas de cancelamento/substituição só podem ser fornecidas pela opção interna de evento conhecido; a tela atual não cria esse estado a partir de um código de processamento.
- A impressão aguarda logo, tabela e fontes; bloqueia documentos que excedam uma página A4. O modelo não redimensiona fontes para caber conteúdo excessivo nem produz uma segunda página de DANFSe.
- Validação local com os XMLs privados das notas 13 e 14: ambos em uma página A4, fontes Arial/Microsoft Sans Serif verificadas no PDF e QR Code decodificado por leitor independente no arquivo rasterizado a 300 dpi. Os exemplos privados não fazem parte do repositório.

## Conta bancária a partir do extrato e recebíveis de notas importadas

- É possível ler o arquivo antes de selecionar a conta. OFX/OFC lê os dados de origem; PDF/planilha tenta identificar os campos no cabeçalho. Arquivos OFX com mais de uma conta de origem são recusados para evitar mistura de movimentações.
- A prévia permite usar uma conta já cadastrada ou abrir “Cadastrar conta identificada”. O usuário revisa banco, código, agência, número, saldo anterior e data inicial e confirma “Salvar e usar esta conta”. A criação da conta e a importação dos movimentos são confirmações separadas.
- Dados ausentes ficam editáveis. O saldo inicial só é preenchido quando consta explicitamente no resumo do arquivo; o saldo final não é usado como saldo inicial. O código bancário é opcional e compatível com contas antigas. A detecção do Nubank usa o cabeçalho e o rodapé institucional, sem confundir dados dos destinatários de Pix com a conta de origem.
- Proteção contra conta duplicada no servidor e na interface, considerando banco, código, agência, número, zeros/máscaras e contas inativas. Quando faltam dados para diferenciar contas com o mesmo número, o cadastro deve ser conferido/completado. Divergência entre conta selecionada e arquivo exige confirmação explícita na prévia.
- Amostra privada do Nubank: 9 movimentos, entradas R$ 5.921,00 e saídas R$ 5.921,78, saldo anterior R$ 11,18. Rodapés e cabeçalhos repetidos entre páginas não contaminam mais as descrições. O PDF/texto privado não é incluído no repositório.
- XML: “Gerar contas a receber” fica marcado por padrão a cada novo lote. O valor é `netAmount` quando informado, senão o total da nota. Vencimento editável, cliente cadastrado pelo XML, criação em aberto e sem pagamento automático. Pode ser desmarcado antes da importação.
- Notas já importadas têm “Gerar conta a receber” no histórico: cria recebível com vencimento/valor revisados ou vincula um lançamento existente, preservando valores e baixas. O vínculo `invoiceId` impede repetição, inclusive ao reimportar. Recebíveis manuais com mesmo número/cliente/valor exigem vínculo, em vez de criar outra conta.
- Não é necessária nova migração SQL. `bankCode` tem padrão vazio e `invoiceId` é opcional para estados anteriores.

O histórico de XMLs mostra todos os meses por padrão, com opção de limitar ao mês selecionado. A prévia de importação permite informar um vencimento individual em cada nota elegível para conta a receber.


### Leitor de PDF no ambiente publicado

A rota de extratos carrega `pdf-parse/worker` antes de `pdf-parse`, configura o worker incorporado e inclui `@napi-rs/canvas` e o binário nativo da plataforma no rastreamento da função. Sem esses arquivos, o build pode concluir e o leitor falhar com `DOMMatrix is not defined` em todo PDF. A configuração segue a [orientação do mantenedor para Next.js/Vercel](https://github.com/mehmet-kozan/pdf-parse/blob/main/docs/troubleshooting.md).

`lib/financeiro/pdf-extract.ts` mantém os limites de 40 páginas e 400 mil caracteres, distingue PDF sem texto, inválido ou protegido por senha e devolve erro temporário (503) em falhas do leitor. O registro de erro contém somente a classe da exceção, sem conteúdo ou identificadores bancários. A autenticação e o acesso à empresa continuam exigidos antes da leitura.

Validação: testes automatizados com PDFs sintéticos, leitura dos extratos locais autorizados e extração em uma pasta isolada contendo somente dependências incluídas no manifesto da função. Os extratos privados não foram adicionados ao repositório. O novo pacote ainda precisa ser publicado e conferido no ambiente Vercel.


O administrador PalSys gerencia assinantes em `/painel/assinantes` e não acessa dados financeiros. O convite por e-mail e a situação dos cadastros anteriores estão detalhados em [Modelo de acesso multiempresa](./modelo-acesso-multiempresa.md#convite-de-acesso-e-separação-do-financeiro).


Implementações e configuração: [WhatsApp](./whatsapp-financeiro.md) e [Acesso exclusivo e autenticador](./acesso-financeiro.md).
