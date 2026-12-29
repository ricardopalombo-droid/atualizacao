# Módulos por assinatura

Em `/painel/assinantes`, o administrador PalSys marca **Financeiro** e/ou **Cadastro de funcionários** ao criar ou editar o assinante. Ambos podem ser desmarcados para suspender o uso sem excluir registros. A configuração pertence ao assinante (empresa direta, escritório ou grupo) e é herdada pelos usuários clientes da mesma carteira; não é uma seleção individual por usuário ou CNPJ dentro de um escritório.

A licença é lida no servidor a cada requisição. Cookies antigos não concedem módulos. Páginas, APIs, convites de funcionários e as autorizações SQL do Financeiro/WhatsApp verificam a licença. Revogar o Financeiro impede trabalhos da IA e novas gravações; não apaga vínculos, mensagens, certificados ou notas.

O Financeiro exige MFA, inclusive quando combinado com funcionários. A exigência anterior de MFA é preservada ao desabilitar o módulo. Dispositivos confiáveis continuam sujeitos à validade e revogação já existentes.

## Instalação

Aplicar `supabase/migrations/20270101_modulos_assinantes.sql` no projeto **funcionarios**, antes de publicar o código. Aplicado em 29/12/2026: 3 assinantes, 1 com Financeiro e 2 com funcionários. A migração inicial preserva acessos financeiros explicitamente configurados ou com empresa financeira existente e os cadastros de funcionários anteriores. Depois disso, executar a migração novamente não reativa módulos desmarcados. Novos assinantes precisam de seleção explícita pelo administrador; as colunas SQL têm padrão falso.

A equipe PalSys continua administrando assinaturas sem acessar dados financeiros ou de funcionários dos assinantes. Esta alteração não implementa preço, cobrança recorrente, franquia de notas ou bloqueio por inadimplência.

## Validação

`npm run test:financeiro` e `npm run build`. Os testes de autorização cobrem quatro combinações de módulos, revogação com cookie existente e isolamento. O teste SQL executa a migração em PostgreSQL local (PGlite), confere backfill e idempotência e bloqueio de WhatsApp/gravação após revogação.
