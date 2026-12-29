# WhatsApp do PalSys Financeiro

Central autorizada pelo usuário: **+55 12 99795-2482** (`5512997952482`). A tela fica em Financeiro > Configurações > WhatsApp.

## Funcionamento

O usuário entra no sistema, seleciona a empresa e gera um código. Abre o link `wa.me` e envia `PALSYS XXXX-XXXX-XXXX-XXXX` pelo WhatsApp que pretende autorizar. A mensagem autenticada pela Meta registra a identidade candidata. O mesmo usuário volta ao sistema, confere o remetente e confirma a autorização. Códigos expiram em 10 minutos, são de uso único, são armazenados somente como hash e não criam pedidos financeiros. Até 3 códigos por empresa em 15 minutos e até 10 tentativas de vínculo por remetente em 15 minutos. Até 10 WhatsApps ativos por empresa.

O telefone já salvo no cadastro empresarial não concede autorização. É usado o BSUID quando disponível, inclusive quando a Meta não compartilha o número. Identidades antigas verificadas por número podem ser atualizadas para BSUID quando a Meta informa ambos. A autorização pode ser removida pela empresa. O vínculo exige usuário ativo e empresa no mesmo tenant; o perfil de cliente exige também o mesmo client_id. O administrador PalSys não acessa esta área.

## Pedidos recebidos

Mensagens de texto de WhatsApps autorizados entram na caixa da empresa, com opção de marcar como conferidas. O ID da mensagem da Meta impede duplicação. Se um remetente representar várias empresas, deve começar a mensagem com `EMPRESA 00000000000000`, seguido do pedido na mesma mensagem. Somente CNPJs das empresas previamente autorizadas são aceitos. O CNPJ do tomador dentro do texto não altera a empresa emitente.

Esta etapa não usa IA para interpretar campos, não cria notas, contas ou baixas e não transmite NFS-e. Áudios, imagens e documentos ainda não são interpretados. A próxima etapa pode transformar pedidos em rascunhos estruturados com a OpenAI, mantendo conferência e confirmação antes da transmissão fiscal.

## Configuração Meta / Vercel

Instalar `supabase/migrations/20261224_financeiro_whatsapp.sql` no projeto da aplicação. As tabelas têm RLS e acesso somente pela service_role; as funções não são executáveis por anon/authenticated.

Variáveis exclusivamente no servidor:

- `WHATSAPP_PHONE_NUMBER_ID`: identificador Meta do número central informado acima.
- `WHATSAPP_ACCESS_TOKEN`: token com permissão de mensagens para esse número.
- `WHATSAPP_APP_SECRET`: segredo do aplicativo Meta, para conferir a assinatura do webhook.
- `WHATSAPP_VERIFY_TOKEN`: segredo aleatório escolhido para verificar a URL do webhook.
- `WHATSAPP_GRAPH_VERSION`: versão suportada da Graph API, no formato `vXX.X`, conforme o painel da Meta.
- `WHATSAPP_ENABLED`: manter `false` até validar a conexão; `true` libera vínculos e atendimento somente no modo `production`.
- `WHATSAPP_MODE`: `production` para o número central; `test` para testar o webhook sem alterar vínculos, pedidos ou respostas das empresas.
- `WHATSAPP_TEST_PHONE_NUMBER`: número de teste fornecido pela Meta, com DDI, usado apenas no modo `test` para conferir o remetente do webhook. Nesse modo o `WHATSAPP_PHONE_NUMBER_ID` também deve ser o do número de teste.

Callback: `https://www.palsys.com.br/api/whatsapp/webhook`. Assinar o campo `messages`. GET valida o verify token e devolve o challenge; POST valida HMAC-SHA256 sobre o corpo original e confere o phone_number_id. Quando a Meta informa o número central no payload, ele também deve corresponder ao número autorizado. A configuração somente no código não registra o número na Meta. O responsável precisa concluir a conexão oficial do WhatsApp Business, verificando a elegibilidade de coexistência com o aplicativo do celular. Não excluir a conta do WhatsApp nem migrar o número sem esse planejamento.

O botão de gerar códigos permanece desabilitado enquanto a configuração do servidor está incompleta, pausada ou em modo de teste. Credenciais preenchidas não comprovam conexão nem permissão para enviar mensagens. Ter uma chave OpenAI não habilita a Cloud API da Meta. Não colocar tokens nem segredos em variáveis NEXT_PUBLIC, repositório, URL ou conversa.

Respostas ficam numa caixa de saída persistente. `after()` tenta enviar até 5 por execução, com reserva de 2 minutos e máximo de 5 tentativas por resposta. Novas mensagens ou ações autenticadas disparam novas tentativas; não existe cron/worker dedicado de reenvio nesta etapa. Respostas antigas deixam de ser tentadas após 23 horas. `sent_at` indica somente aceitação pela API, que agora exige um ID de mensagem na resposta. O webhook registra eventos de envio, entrega, leitura e falha nos logs do servidor, incluindo códigos de erro e orientação, sem telefones, texto, tokens ou payload completo. Eventos de entrega/leitura não ficam persistidos nem aparecem na interface nesta etapa. Eventos somente de status nunca disparam a caixa de saída.

## Retomada do teste Meta

Na sessão de configuração, a Meta forneceu o número de teste **+1 555-645-8253**, Phone Number ID `1461790700358449`, conta de mensagens `1114255184962640` e aplicativo `1128923833462446`. O número PalSys foi confirmado apenas como destinatário. O teste falhou com `130497` (restrição da conta para enviar ao país); o Gerenciador mostrava o número conectado, qualidade alta e zero problemas de conta disponíveis para revisão. A ferramenta de relato de bugs exigiu app com mais de 24 horas de existência. Aguardar esse prazo não garante remover o bloqueio de mensagens.

Após a sincronização/publicação pelo responsável, configurar no servidor `WHATSAPP_MODE=test`, `WHATSAPP_ENABLED=false`, `WHATSAPP_TEST_PHONE_NUMBER=15556458253` e `WHATSAPP_PHONE_NUMBER_ID=1461790700358449`, além dos quatro segredos/parâmetros restantes (token de acesso, segredo do app, verify token e versão Graph). Renovar o token se necessário, sem o copiar para arquivos versionados. Configurar o callback indicado acima na Meta e assinar `messages`. Essa etapa depende de credenciais e de permissão da Meta; apenas editar o código não conecta o webhook.

Repetir a mensagem de exemplo no painel da Meta e verificar o status final no webhook, não apenas a indicação inicial de envio. Para testar entrada, enviar uma mensagem do destinatário autorizado ao número de teste. O modo `test` valida assinatura, Phone Number ID e número informado pela Meta, registra apenas a contagem de mensagens nos logs e retorna confirmação técnica; não grava conteúdo, não chama o banco e não envia respostas. O fluxo de pedidos e a IA não são exercitados nesse modo.

Para atendimento real, conectar oficialmente a central preservando o WhatsApp do celular, configurar o Phone Number ID e credenciais correspondentes, voltar a `WHATSAPP_MODE=production` e somente após validação definir `WHATSAPP_ENABLED=true`. O número de teste jamais deve ser cadastrado como a central das empresas. Esta preparação não altera variáveis na Vercel nem o cadastro do número na Meta.

## Validação e estado

Testes Node validam assinatura, filtragem do número, BSUID, isolamento e revogação. As funções SQL foram exercitadas em PostgreSQL descartável via PGlite, com expiração, deduplicação e seleção explícita entre empresas. O fluxo no navegador passou pela geração do código, webhook local assinado, confirmação, caixa de pedidos, conferência e revogação, sem envio à Meta. A estrutura também foi instalada no Supabase `funcionarios`, sem criar vínculos reais ou enviar mensagens para a Meta. O teste real com o número central depende das credenciais e da publicação controlada pelo usuário.

Referências: [webhooks da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), [identificadores BSUID](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids), [coexistência com WhatsApp Business](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).


## Datafy / coexistência

O canal PalSys Financeiro (`9da79e11-fad4-4e13-9fb5-024b1a00b182`) foi conectado oficialmente em coexistência, preservando o WhatsApp Business no celular. WABA `2286464321765797`; Phone Number ID `1016762704856754`. O painel confirmou a conexão, mas isso não comprova envio ou recebimento pelo PalSys.

Na Vercel, somente em Production, usar `WHATSAPP_PROVIDER=datafy`, `WHATSAPP_MODE=production` e as variáveis `DATAFY_PHONE_NUMBER_ID`, `DATAFY_WABA_ID`, `DATAFY_ACCESS_TOKEN` (token do canal) e `DATAFY_WEBHOOK_SECRET` (secret existente na aba Webhooks). Nenhum secret deve ser versionado. As variáveis Meta existentes são preservadas; não são usadas para autenticar Datafy. `WHATSAPP_ENABLED=true` libera o vínculo e o recebimento para as empresas após publicar e validar esta integração.

No canal Datafy, cadastrar **https://www.palsys.com.br/api/whatsapp/datafy**, selecionando somente **messages**. Não cadastrar ecos de mensagens do celular, contatos ou histórico como pedidos. A Datafy reencaminha o payload Meta original. A rota confere `x-datafy-signature-256` sobre `{x-datafy-timestamp}.{corpo cru}`, aceita no máximo cinco minutos de diferença e confere WABA, Phone Number ID e o número central. O segredo Meta não valida essas entregas. O GET desta rota é apenas uma checagem de configuração sem gravar dados. O callback Meta antigo permanece em `/api/whatsapp/webhook`, mas seu POST fica bloqueado quando o provedor selecionado é Datafy.

O envio usa `https://cloud.datafyapi.com.br/v1/{phone_number_id}/messages` e Bearer do canal Datafy. Mesmas regras de BSUID, isolamento entre empresas, confirmação do vínculo, deduplicação SQL por ID da mensagem e conferência manual. Nenhuma nota é emitida automaticamente. Mensagens são persistidas antes do HTTP 200 para não confirmar recebimento de um pedido que falhou no banco; as respostas saem com `after()`. As reentregas de mensagens da Datafy são limitadas (2s, 10s, 30s); uma indisponibilidade prolongada exige acompanhamento dos logs. Não há fila externa de entrada nesta etapa.

Após sincronização e deployment, conferir GET da rota, recusa de POST sem assinatura, configuração salva no painel e teste real enviando um código gerado pelo Financeiro a partir de outro WhatsApp. O envio/entrega e um pedido real dependem desse teste; não substituir por um payload fabricado ou por um histórico antigo.

Referências: [autenticação Datafy](https://developers.datafyapi.com.br/api-reference/whatsapp/visao-geral/autenticacao), [assinatura Datafy](https://developers.datafyapi.com.br/api-reference/whatsapp/webhooks/validar-assinatura), [entrega de eventos](https://developers.datafyapi.com.br/api-reference/whatsapp/webhooks/receber-eventos).


## Assistente de rascunhos por IA

Instalar `supabase/migrations/20261228_whatsapp_ai.sql` no Supabase da aplicação antes de publicar o código. Migração aditiva: mantém os vínculos e os pedidos anteriores; não envia histórico à OpenAI. Novas mensagens de texto autorizadas geram jobs persistentes; desafios de vínculo, remetentes não autorizados e anexos não acionam IA. RLS e RPCs limitadas à service_role. O vínculo e o acesso do usuário à empresa são conferidos novamente na conclusão, e a revogação impede respostas da fila com dados do pedido.

Reutiliza `OPENAI_API_KEY` e `OPENAI_MODEL` da Vercel, com `OPENAI_WHATSAPP_MODEL` opcional. `WHATSAPP_AI_ENABLED=false` pausa só a IA e mantém o recebimento manual. Usa Responses com JSON Schema estrito, `store:false`, limite de saída e prazo de 18 segundos. Não há tools, consultas a outras empresas nem transmissão fiscal. Só o texto do pedido, dados já coletados, pergunta anterior, nome do emitente e data atual entram no prompt. Cadastro do tomador pode completar campos apenas por correspondência local exata e única, dentro da mesma empresa. Não enviar certificados ou senhas por WhatsApp. Dados pessoais do pedido são tratados pela OpenAI para interpretação; a interface informa isso e orienta revisar o resumo.

Campos solicitados: nome e CPF/CNPJ válido do tomador, descrição, valor em centavos, competência e vencimento. E-mail e endereço são opcionais na coleta; a revisão fiscal ainda pode exigir complementos. Validação do servidor confere documentos, datas reais e valor positivo. O assistente apresenta resumo e exige `CONFIRMAR <código>` exato; uma correção troca o código. Um `sim` não confirma. `PEDIR NOTA` é o único comando que inicia a IA. `FALAR COM ATENDENTE` interrompe a IA e preserva o pedido para atendimento humano. `CANCELAR` encerra o pedido ativo. Após confirmar, cancelar ou ficar 24 horas sem atividade, mensagens comuns ficam sem resposta automática até outro `PEDIR NOTA`. Um WhatsApp com várias empresas inicia com `EMPRESA <CNPJ> PEDIR NOTA`; uma única empresa com pedido ativo fica selecionada, mas, havendo vários pedidos ativos para esse número, cada mensagem deve identificar a empresa. O emitente vem do vínculo, nunca da IA.

A confirmação salva uma única entrada em `state.invoiceDrafts` da empresa, com auditoria e incremento de versão atômicos. Notas de serviço mostra os rascunhos e oferece atualizar a lista. A revisão permite selecionar o cliente com o mesmo CPF/CNPJ e um serviço local para criar uma venda em **rascunho**, sem contas a receber. A transmissão NFS-e continua indisponível até a integração fiscal. Nenhuma sequência de mensagens emitirá documento fiscal automaticamente.

Processamento: reserva por vínculo, ordem por recebimento, lease de 90 segundos e confirmação condicional por token de reserva. Cada função processa até dois jobs; se houver pendências, solicita continuação em `/api/maintenance/whatsapp-ai` com o `CRON_SECRET` já existente. Essa rota não aceita chamadas sem autorização. `after()` mantém o processamento fora da entrega do webhook. Uma chamada da IA que falha produz resposta de indisponibilidade e conserva os dados anteriores; o usuário pode reenviar. Jobs interrompidos abruptamente ficam disponíveis após o lease e são retomados por nova mensagem ou Atualizar na tela WhatsApp. Limites: 30 mensagens por vínculo por hora, 20 etapas por conversa, três reservas por job e validade de 23 horas para o processamento/respostas. Não existe scheduler independente para recuperar uma interrupção sem tráfego. Monitore logs e use Atualizar quando necessário.

Testes cobrem coleta, correções, confirmação exata, cancelamento, documentos/datas inválidos, recusa/incompletude/erros da OpenAI, isolamento, fila, concorrência, revogação e rascunho idempotente. Testes simulados não confirmam o saldo ou a disponibilidade da chave em produção. Após sincronizar, realizar conversa real pelo número autorizado e conferir resumo, confirmação e rascunho no Financeiro.


## Pedidos organizados e início explícito

A migração `20261231_whatsapp_pedidos.sql` foi instalada no Supabase **funcionarios**. Conferência remota: as 5 mensagens foram preservadas e organizadas em 1 histórico anterior; 1 rascunho, 1 certificado e 6 tentativas fiscais permaneceram preservados. RLS e acesso somente pelo servidor foram verificados. O código novo ainda precisa ser sincronizado/publicado pelo proprietário. O worker antigo é desativado na migração para impedir interpretação de mensagens sem suporte ao novo fluxo durante a publicação.

A tabela `finance_wa_orders` guarda identidade própria de cada pedido, empresa, vínculo, situação, dados coletados e referência ao rascunho. Mensagens e respostas registradas aparecem juntas por pedido no painel, com busca, situação e paginação de mensagens anteriores. As mensagens fora de pedidos aparecem em uma seção separada. A exclusão de um rascunho não apaga o histórico. Mensagens anteriores à migração foram agrupadas por vínculo em “Histórico anterior”; não foram inventadas divisões por pedido antigo.

O recebimento chama `finance_wa_receive_orders`. Sem pedido ativo e sem `PEDIR NOTA`, a mensagem é registrada sem trabalho de IA e sem resposta automática; a exceção são respostas necessárias a um comando explícito de vínculo ou início de pedido. `PEDIR NOTA` sozinho abre um pedido e pede os dados; repetir esse comando durante o mesmo pedido não limpa os dados. Para começar outro, confirmar/cancelar o atual ou usar atendimento humano antes do novo início. `NOVA NOTA` deixa de abrir pedidos.

`FALAR COM ATENDENTE` cancela os trabalhos pendentes e em processamento do remetente, invalida leases e suprime respostas pendentes. Um worker atrasado não consegue salvar uma resposta ou rascunho após a pausa. A mensagem de pausa é fixa, sem chamada à OpenAI. O atendimento humano fica disponível no painel, sem promessa de envio automático de alertas para a equipe. Para iniciar depois, enviar `PEDIR NOTA`; será criado outro pedido, preservando o atendimento anterior. Para um mesmo número autorizado em várias empresas, o comando de atendimento humano pausa os pedidos desse remetente.

A fila mantém a ordem por vínculo e permite processar clientes diferentes independentemente. A confirmação exata salva um único rascunho, com `conversationId` apontando para o pedido. Jobs, mensagens e rascunhos continuam protegidos pelo vínculo e pelo escopo da empresa. Nenhum comando desse fluxo transmite uma NFS-e.

Teste manual após publicação: enviar uma mensagem comum (IA silenciosa), `PEDIR NOTA`, dados em partes, `FALAR COM ATENDENTE` e mais uma mensagem comum (IA continua silenciosa). Depois, abrir outro pedido com `PEDIR NOTA`, completar os dados e confirmar o código. Conferir no painel os pedidos separados e o rascunho. Nenhuma mensagem foi enviada pelo assistente em nome de clientes durante esta implementação.
