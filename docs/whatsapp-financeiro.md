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

Callback: `https://www.palsys.com.br/api/whatsapp/webhook`. Assinar o campo `messages`. GET valida o verify token e devolve o challenge; POST valida HMAC-SHA256 sobre o corpo original e confere o phone_number_id. Quando a Meta informa o número central no payload, ele também deve corresponder ao número autorizado. A configuração somente no código não registra o número na Meta. O responsável precisa concluir a conexão oficial do WhatsApp Business, verificando a elegibilidade de coexistência com o aplicativo do celular. Não excluir a conta do WhatsApp nem migrar o número sem esse planejamento.

O botão de gerar códigos permanece desabilitado enquanto a configuração do servidor está incompleta. Ter uma chave OpenAI não habilita a Cloud API da Meta. Não colocar tokens nem segredos em variáveis NEXT_PUBLIC, repositório, URL ou conversa.

Respostas ficam numa caixa de saída persistente. `after()` tenta enviar até 5 por execução, com reserva de 2 minutos e máximo de 5 tentativas por resposta. Novas mensagens ou ações autenticadas disparam novas tentativas; não existe cron/worker dedicado de reenvio nesta etapa. Respostas antigas deixam de ser tentadas após 23 horas. Uma resposta aceita pela API não é confirmação de leitura ou entrega. Eventos de entrega/leitura ainda não aparecem na interface.

## Validação e estado

Testes Node validam assinatura, filtragem do número, BSUID, isolamento e revogação. As funções SQL foram exercitadas em PostgreSQL descartável via PGlite, com expiração, deduplicação e seleção explícita entre empresas. O fluxo no navegador passou pela geração do código, webhook local assinado, confirmação, caixa de pedidos, conferência e revogação, sem envio à Meta. A estrutura também foi instalada no Supabase `funcionarios`, sem criar vínculos reais ou enviar mensagens para a Meta. O teste real com o número central depende das credenciais e da publicação controlada pelo usuário.

Referências: [webhooks da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint), [identificadores BSUID](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids), [coexistência com WhatsApp Business](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).
