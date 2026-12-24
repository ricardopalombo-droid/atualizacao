# Modelo de Acesso Multiempresa

## Objetivo

Organizar a plataforma para que a PalSys alugue o sistema para um assinante, e esse assinante cadastre os próprios clientes sem misturar dados entre empresas.

## Estrutura

### 1. PalSys

- dona da plataforma
- gerencia planos, limites e suporte
- por padrão **não deve acessar dados pessoais de funcionários**
- gerencia os assinantes e dados cadastrais administrativos
- não abre o financeiro das empresas, nem mesmo usando as APIs diretamente

### 2. Assinante

Exemplo: `Escritório X`

- compra o acesso da PalSys
- recebe um limite de clientes (`max_clients`)
- pode ver apenas os clientes e funcionários vinculados ao próprio `subscriber_id`

### 3. Cliente do assinante

Exemplo: os `10 clientes` do Escritório X

- cada cliente pertence a um assinante
- cada cliente possui login próprio
- cada cliente vê apenas os próprios funcionários

### 4. Funcionário

- recebe o link público de preenchimento
- não ganha acesso administrativo ao painel
- preenche apenas o próprio cadastro básico

## Tabelas

### `subscribers`

Representa o assinante que alugou o sistema.

Campos principais:
- `id`
- `name`
- `email`
- `max_clients`
- `max_employees`

### `clients`

Representa as empresas do assinante.

Campos principais:
- `id`
- `subscriber_id`
- `name`
- `email`
- `cnpj`
- `max_employees`

### `app_users`

Representa os usuários com login administrativo.

Papéis:
- `palsys_admin`
- `subscriber_admin`
- `client_user`

Regras:
- `palsys_admin`: sem `subscriber_id` e sem `client_id`
- `subscriber_admin`: com `subscriber_id` e sem `client_id`
- `client_user`: com `subscriber_id` e com `client_id`

Campos importantes:
- `email`
- `full_name`
- `role`
- `subscriber_id`
- `client_id`
- `can_view_personal_data`
- `is_active`

### `employees`

Representa os funcionários.

Vínculo:
- cada funcionário pertence a um `subscriber_id`
- cada funcionário pertence a um `client_id`

### `dependents`

Representa dependentes vinculados ao funcionário.

## Regras de visibilidade

### PalSys

Por padrão:
- vê assinantes, clientes, limites, volume de uso e status operacionais
- não vê CPF, endereço, documentos e dados sensíveis

Exceção:
- acesso excepcional somente com base legal, auditoria e trilha de acesso

### Assinante

- vê todos os clientes vinculados ao próprio `subscriber_id`
- vê todos os funcionários dos próprios clientes

### Cliente

- vê apenas o próprio registro de empresa
- vê apenas funcionários com o mesmo `client_id`

## Exemplo prático

### Cenário

- PalSys aluga o sistema para `Escritório X`
- `Escritório X` pode cadastrar `10 clientes`
- cada cliente terá seus próprios funcionários

### Fluxo

1. A PalSys cria o assinante `Escritório X`.
2. O assinante recebe `max_clients = 10`.
3. O assinante cadastra os 10 clientes.
4. Para cada cliente, é criado ao menos um `client_user`.
5. Cada `client_user` cadastra funcionários da própria empresa.
6. Cada funcionário salvo fica vinculado a:
   - `subscriber_id` do Escritório X
   - `client_id` do cliente correto

## Próximas telas recomendadas

1. Cadastro de assinantes
2. Cadastro de clientes do assinante
3. Gestão de usuários por cliente
4. Lista filtrada de funcionários por cliente
5. Painel administrativo da PalSys com visão sem dados sensíveis


## Convite de acesso e separação do financeiro

Em `/painel/assinantes`, a PalSys cadastra o perfil Escritório contábil ou Prestador direto / empresa (o perfil Grupo empresarial continua disponível). O login é o e-mail de acesso normalizado. O novo usuário recebe `subscriber_admin` com um `subscriber_id` próprio. Para o prestador direto, o assinante tem limite cadastral de uma empresa.

A gestão não define nem recebe a senha. O cadastro cria um token aleatório, armazena somente o hash e envia ao responsável um link de uso único com validade de 72 horas. A rota de definição consome o token com condição de hash e validade no próprio UPDATE, evitando reutilização simultânea. Este fluxo segue as recomendações de [tokens de recuperação da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

Falha no SMTP não duplica o assinante: o cadastro fica salvo e a tela indica o problema. Reenviar convite gera um novo token e invalida o anterior. Contas que já definiram senha usam Esqueci minha senha; a gestão PalSys não troca senhas nem o e-mail de login de uma conta existente. A lista mostra somente o estado Aguardando ativação / Senha definida, nunca hash ou link de ativação.

`/financeiro` redireciona `palsys_admin` para a gestão de assinantes. O servidor bloqueia esse papel em listagem, consulta, alterações e leitura de extratos PDF. Escritórios continuam limitados ao próprio tenant; usuários de cliente ainda exigem o mesmo `subscriber_id` e `client_id`. A demonstração pública continua com dados fictícios. As [regras de autorização da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) orientam a validação no servidor em cada operação.

### Configuração e publicação

Usa o SMTP existente na Vercel: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, opcional `SMTP_FROM`, além de `NEXT_PUBLIC_SITE_URL=https://www.palsys.com.br`. Porta 465 usa TLS desde o início; 587 usa negociação SMTP/STARTTLS. Não colocar credenciais no navegador nem no repositório. Não foi enviado nenhum e-mail real durante o desenvolvimento.

Não há mudança de esquema SQL: os campos de ativação já fazem parte de `app_users`. Os cadastros financeiros feitos anteriormente no tenant pessoal `user:<id>` não são apagados nem transferidos automaticamente e deixam de ser acessíveis pelo administrador PalSys. Antes de uso real, definir e conferir o assinante destinatário e o vínculo das empresas existentes, preservando seus IDs, notas, lançamentos e extratos. Não executar transferências por nome/CNPJ sem confirmação do responsável e do e-mail de acesso.

Validação: `npm run test:financeiro` inclui cenários de convite, reenvio após falha, vínculo do prestador, rollback de cadastro incompleto, bloqueio do administrador, isolamento entre escritórios/clientes e uso único/expiração do link.


### Vinculação dos dados anteriores

A vinculação solicitada foi aplicada diretamente à base, após confirmação do e-mail do destinatário. Criado assinante do tipo prestador direto (`company`), usuário `subscriber_admin` e cliente vinculado. A empresa financeira manteve o ID e o JSON de estado integral; apenas tenant, vínculo do cliente, versão e data de alteração foram atualizados. A transação verificou a origem e a versão, recusou destinatário preexistente e registrou `transfer-to-subscriber` em `finance_audit`. Conferência posterior: 7 notas, 7 contas e 40 movimentos preservados, vínculos de tenant e cliente consistentes. O SQL específico com os identificadores privados foi mantido fora do repositório. A publicação das mudanças de interface e bloqueio do administrador continua sob controle do usuário.

Após a vinculação autorizada, o endpoint de recuperação de senha publicado respondeu HTTP 200 à solicitação do primeiro acesso. A base confirmou link ativo, senha ainda não definida, nenhum workspace restante no tenant administrativo anterior e um registro de auditoria da transferência. O e-mail atual usa o assunto de redefinição de senha e o prazo de 2 horas da rota existente.
