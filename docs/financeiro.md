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
- Importação bancária OFX e CSV (`id;data;descricao;valor`), deduplicação por FITID/conta, conciliação e reversão.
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

- A NFS-e ainda **não é transmitida**: faltam o fornecedor/adaptador fiscal, a gestão do certificado A1 e a homologação. Nenhum número fiscal, XML ou autorização é inventado. A relação de notas emitidas fica vazia até essa integração.
- NF-e de produtos, cancelamento/substituição fiscal e recebimento de XML/ZIP ainda não estão implementados.
- OCR de despesas, importação de extratos PDF/XLSX/OFC, códigos fiscais oficiais com pesquisa e automação de contratos de venda ainda precisam de integração. Hoje as recorrências geram contas, não notas/vendas automaticamente.
- O catálogo de produtos tem quantidade inicial, mas ainda não movimenta estoque. Fotos, dimensões e classificação tributária completa de mercadorias ficam para a próxima etapa.
- A autenticação reutiliza o site; não adiciona MFA nem cobrança/planos próprios do financeiro. A gestão de assinantes permanece no painel existente.
- A conciliação cria a baixa a partir do movimento importado; o vínculo a uma baixa já existente não está implementado.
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
