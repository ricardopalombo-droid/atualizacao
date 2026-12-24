# Acesso exclusivo ao Financeiro e autenticador

Contas com `app_users.finance_only=true` entram diretamente em `/financeiro`. O painel geral as redireciona para lá; páginas e APIs de outros módulos deixam de aceitar essa sessão. O isolamento usa o perfil persistido no banco em cada solicitação, e não apenas botões ocultos. Novos assinantes recebem esse perfil por padrão, com opção explícita na gestão PalSys para os outros produtos da plataforma. Os demais assinantes existentes permanecem com o escopo anterior.

## Login e confiança por 30 dias

Para essas contas, após validar a senha, o servidor emite somente uma sessão parcial de verificação, válida por 10 minutos. Na primeira entrada, a pessoa cadastra o QR Code no Google Authenticator, Microsoft Authenticator ou aplicativo TOTP compatível. A senha e o aplicativo são exigidos antes de liberar a sessão financeira. O código tem 6 dígitos, período de 30 segundos e tolerância de um período para relógios; um contador já usado não pode ser reutilizado. São 5 tentativas por desafio e até 5 desafios por usuário em 15 minutos.

A opção “Confiar neste dispositivo por 30 dias” fica desmarcada inicialmente. Só cria confiança depois de um código ou recuperação válido. Usa um cookie aleatório HttpOnly/Secure/SameSite e armazena apenas o hash no banco. A senha continua obrigatória. O registro expira em 30 dias sem renovação automática a cada login. Em outro navegador, modo anônimo ou depois de limpar cookies, o código será necessário novamente.

Em Configurações > Segurança, a pessoa pode remover a confiança de um dispositivo ou de todos. Dispositivos pertencem ao próprio usuário. Troca de senha, desativação ou alteração dos vínculos/papel invalida confiança e sessões anteriores pela versão de autenticação. Sair encerra a sessão, mas mantém a confiança explicitamente escolhida até expiração ou revogação.

Na ativação, são apresentados uma única vez 8 códigos de recuperação de uso único. O usuário deve guardá-los fora do dispositivo. A redefinição de senha por e-mail não desabilita o autenticador nem recria os códigos. Recuperação de conta sem aplicativo e sem códigos exige um processo de verificação do responsável; não há botão administrativo de remoção automática do segundo fator.

## Configuração e publicação

Executar `supabase/migrations/20261224_access_mfa.sql` antes de publicar o código. Instala campos, tabelas privadas, limites e consumo atômico dos desafios. A migração foi instalada na base `funcionarios`; a conta indicada pelo usuário foi marcada como exclusiva do Financeiro, preservando 7 notas, 7 contas e 40 movimentos. O autenticador dessa conta permanece não ativado: a própria responsável deve ler o QR Code após a publicação. Nenhuma senha ou semente real foi criada pela automação.

As sementes TOTP ficam cifradas por AES-256-GCM com chave derivada via HKDF e contexto do usuário. O servidor usa `APP_MFA_ENCRYPTION_KEY` quando definida; caso contrário, deriva da `APP_SESSION_SECRET`, ou da chave legada `APP_LOGIN_PASSWORD`. Manter a chave de servidor estável e protegida: sua substituição sem migração impede decifrar as sementes existentes. Recomenda-se chave dedicada e cópia protegida antes de ativar usuários. Não enviar essa chave pela conversa nem adicioná-la ao Git. A implementação TOTP usa a biblioteca OTPAuth, sem algoritmo OTP próprio.

As telas não mostram semente ou QR após ativação. As respostas de verificação não são armazenáveis em cache. A sessão completa expira em 8 horas e verifica o usuário ativo, vínculo, versão e eventual dispositivo revogado no banco. Administradores PalSys e outros produtos mantêm o fluxo existente; esta obrigatoriedade se aplica às contas exclusivas do Financeiro.

Testes cobrem login parcial, bloqueio de sessão antiga, expiração/revogação de confiança, limite de tentativas, recuperação de uso único e operações atômicas em PostgreSQL descartável. O fluxo também foi verificado em navegador com usuário fictício e banco local descartável: ativação, oito códigos de recuperação, login com dispositivo confiável, bloqueio de outros módulos, saída, revogação e entrada com recuperação, sem erros de execução. [Orientação OWASP de MFA](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) e [OTPAuth](https://github.com/hectorm/otpauth).
