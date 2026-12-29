# NFS-e Nacional: homologação e produção

Implementado em `Configuração fiscal` do Financeiro, por empresa. O sistema prepara e assina a DPS 1.02, valida no XSD oficial, transmite por mTLS à SEFIN do ambiente selecionado e registra o retorno. O seletor de ambiente mantém configurações, histórico e numeração separados. Homologação usa `tpAmb=2`; produção usa `tpAmb=1` e o endpoint oficial v2 (`https://sefin.nfse.gov.br/v2`). Trocar o ambiente ou salvar a configuração não transmite notas.

## Publicação e configuração

1. Sincronizar os arquivos do projeto `atualizacao` pelo fluxo habitual do proprietário. A sincronização não foi feita pelo assistente.
2. A migração `supabase/migrations/20261229_nfse_homologacao.sql` foi instalada no Supabase **funcionarios** (`huhhezsidzxmnsoknovo`). Em outras instalações, executar após a migração do WhatsApp, que contém `finance_wa_assert_scope`.
3. O servidor precisa de `APP_SESSION_SECRET` com pelo menos 32 caracteres ou de `FINANCE_CERTIFICATE_KEY` dedicada com pelo menos 32 caracteres. Sem isso, a tela bloqueia o upload do A1. Guardar cópia protegida da chave. Não rotacioná-la sem migrar ou reenviar os certificados já cifrados.
4. No cadastro da empresa, conferir CNPJ, inscrição municipal e regime. Na configuração fiscal, informar municípios IBGE, série e próximo número **de homologação**, código nacional do serviço e os enquadramentos tributários. A numeração de produção/importações permanece independente.
5. Enviar o certificado **e-CNPJ A1 RSA** `.pfx` ou `.p12` de até 256.000 bytes e sua senha diretamente no formulário. A raiz de CNPJ deve corresponder ao emitente. Não enviar arquivo/senha por chat, Git ou e-mail.
6. Selecionar uma venda de serviço ou pedido WhatsApp confirmado, informar o endereço estruturado do tomador e preparar a DPS. Campos do contato podem preencher esse endereço. Dados ausentes em endereço livre não são adivinhados.
7. Conferir resumo e tributos, marcar a autorização específica e clicar **Enviar em homologação**. Após a autorização, baixar o XML ou abrir a conferência/impressão. A nota de teste não gera contas a receber nem altera o livro de notas importadas de produção.

## Limites do primeiro conector

- MEI e Simples Nacional; operação tributável, sem regime especial, um serviço por nota, sem descontos. Regime normal, benefícios, imunidade, exportação, retenção por intermediário e demais operações exigem implementação própria antes de liberação.
- O código do serviço cadastrado na venda prevalece sobre o padrão fiscal. Código nacional: 6 dígitos; código municipal: 3 quando exigido; NBS: 9 quando aplicável.
- Para competências a partir de 2027, o conector exige os campos IBS/CBS. CST, classificação e indicador de operação devem ser conferidos com a contabilidade; o software não determina enquadramento tributário automaticamente.
- A1 do emitente ou da mesma raiz. e-CPF, A3 e procuração não estão habilitados. A validação local confere o PKCS#12, a chave correspondente, CNPJ, emissor declarado e validade. A cadeia ICP-Brasil e a revogação dependem da validação da SEFIN.
- A autorização também depende da habilitação/parametrização do município. A homologação real da DPS 6 foi confirmada pelo XML fornecido pelo proprietário (NFS-e 2, tpAmb=2, cStat=100). A transmissão em produção ainda não foi realizada; testes locais não comprovam aceitação em produção.
- A confirmação do WhatsApp continua salvando um rascunho. A transmissão fiscal exige a confirmação separada no painel.

## Proteção e recuperação

O arquivo A1 e a senha são cifrados com AES-256-GCM usando chave derivada por HKDF, com contexto de empresa e assinante autenticado. Somente o backend com `service_role` lê esses campos; as respostas ao navegador contêm apenas metadados. RLS e revogação de privilégios bloqueiam acesso direto por `anon` e `authenticated`. O acesso do aplicativo reutiliza a sessão/MFA e o escopo do assinante/cliente. Certificados nunca entram no JSON de estado financeiro.

As tentativas são duráveis. A reserva de número é atômica e não retrocede. Um envio só pode sair do estado `prepared` uma vez. Resposta incerta, timeout ou função interrompida exigem **Consultar DPS**; não há reenvio automático. Consulta em andamento pode ser recuperada após um minuto. Uma autorização ou resultado incerto bloqueia nova preparação da mesma origem. Após rejeição definitiva, o botão Preparar nova tentativa substitui a tentativa rejeitada por outra preparação com nova numeração, mantendo o erro anterior no histórico. O mesmo requestId continua idempotente. Não substitui resultados incertos ou autorizações e não transmite automaticamente. A data/hora da DPS usa America/Sao_Paulo explicitamente, preservando o instante real e a competência. Após mudança dos dados ou do certificado, preparar nova DPS. O sistema compara o emitente, pedido, endereço, configurações e certificado com o snapshot preparado antes do envio.

Autorização requer XML de retorno em homologação, CNPJ emitente esperado, chave de 50 posições correspondente ao padrão TSChaveNFSe (numérica legada ou alfanumérica v1.02) e ID da DPS esperado na estrutura do XML. XML autorizado fica separado das importações de produção. Não registrar payloads, senhas, chaves privadas ou certificados em logs.

## Referências oficiais

- [APIs de produção restrita e produção](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/apis-prod-restrita-e-producao).
- [Layout e XSD de produção restrita](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/producao-restrita).
- [Manual de contribuintes — API](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-emissor-publico-api-snnfse-v1.0-20250317.pdf/@@display-file/file).
- [Manual integrado — assinatura do padrão nacional](https://www.gov.br/nfse/pt-br/biblioteca/manuais-e-tutoriais/manual-integrado-nfse). A assinatura XML usa as opções de interoperabilidade exigidas pelo padrão nacional, implementadas pela biblioteca `xml-crypto`.

Verificação: `npm run test:financeiro` inclui testes de A1 sintético (sem confiança fiscal), cifragem/isolamento, assinatura e XSD, transporte simulado, contador e estados SQL em PGlite. `npm run build` verifica compilação e empacotamento. Não substituem o teste real em produção restrita.

## Rejeição E0120 — inscrição municipal no CNC

A opção **Enviar inscrição municipal do prestador na DPS**, marcada por padrão, controla somente a tag `prest/IM`. Se o ambiente retornar E0120, desmarcar a opção, salvar e preparar nova tentativa antes de confirmar o envio. O CNPJ e a inscrição do cadastro são preservados. Com a opção desmarcada, a ausência de IM não bloqueia a preparação; com ela marcada, uma IM preenchida continua obrigatória. Não é feita nova transmissão automática. A necessidade desse campo depende dos dados complementares registrados no CNC do ambiente/município.

Nas rejeições E0120, o botão **Salvar sem IM e preparar nova tentativa** salva a configuração com `sendMunicipalRegistration=false` e somente após sucesso solicita a preparação. Não transmite a DPS; a confirmação de envio continua separada. Novas tentativas mostram **IM na DPS: enviada/omitida**, extraído do XML gerado. Tentativas anteriores sem esse metadado não recebem indicação presumida.

## Recuperação de resultado pendente — chave alfanumérica

O XSD oficial `tiposSimples_v1.02.xsd`, tipo `TSChaveNFSe`, permite letras maiúsculas na inscrição federal e no código aleatório da chave de 50 posições. O validador compartilhado mantém exatamente essas posições, aceitando também chaves antigas numéricas. Transporte, leitura da autorização e DANFSe usam esse validador. O QR Code de homologação aponta para a consulta pública do mesmo ambiente.

A recuperação utiliza somente `GET /dps/{id}` e `GET /nfse/{chave}`. Se a consulta por identificador com prefixo for recusada/não encontrada (HTTP 400/404), tenta uma única consulta GET sem o prefixo literal DPS para compatibilidade entre versões. Não chama POST /nfse, não gera XML/DPS, não reserva número e não muda a origem. Erros exibem o status HTTP e as mensagens oficiais (inclusive o campo singular `erro`), sem registrar certificado, senha, XML completo ou o corpo bruto do retorno.

A finalização pela aplicação valida a chave, revalida o vínculo ativo usando `finance_wa_assert_scope` e grava o resultado com predicados atômicos de empresa, assinante, tentativa, token da operação e estado `submitting`. Isso preserva as proteções da RPC original `finance_nfse_finish`, cuja versão já instalada limita a chave a números. A atualização funciona nas bases existentes, sem executar SQL manual ou ampliar privilégios. Resultado tardio ou token divergente não sobrescreve outra operação. Autorizações e resultados incertos continuam bloqueando reenvio.

A correção foi validada com consultas simuladas e persistência em PGlite. O retorno real da DPS 6 não foi acessado no ambiente local, que não possui credenciais autenticadas da Vercel/Supabase. Após sincronização/publicação, utilizar **Consultar DPS na SEFIN** na tentativa existente. Não preparar nem transmitir outra DPS para recuperar o resultado.


## Atualização dos ambientes — 30/12/2026

A migração `supabase/migrations/20261230_nfse_ambientes.sql` foi aplicada com sucesso pelo SQL Editor do Supabase **funcionarios** (`huhhezsidzxmnsoknovo`), após a migração fiscal existente. A conferência remota confirmou 1 configuração, 1 certificado salvo e as 6 tentativas anteriores preservadas; o perfil de homologação manteve configuração, assinante e contador idênticos. As quatro funções novas foram instaladas e a proteção RLS/privilégios foi verificada. O projeto de cobrança/Mercado Pago não foi alterado. Em outras instalações, executar esta migração antes de liberar produção; sem ela, o código mantém homologação disponível e mostra a instrução de instalação na produção.

- O certificado cifrado continua compartilhado pelos dois ambientes da mesma empresa. A migração preserva o certificado e o histórico existente, classifica tentativas antigas como homologação e cria perfis fiscais separados, acessíveis somente pelo servidor.
- Produção exige o XML da NFS-e própria de produção mais recente **pela data/hora de emissão**, independentemente da ordem de importação. A série DPS é a dessa nota, normalizada numericamente. A sequência começa após a maior DPS importada ou já reservada na mesma série e ambiente. Séries `00023` e `23` representam a mesma série. Notas de terceiros, NF-e e homologação não servem como referência. A falta de DPS na nota mais recente ou séries diferentes sem horário distinguível bloqueiam a preparação para conferência.
- A tela exibe a nota, data, série e próxima DPS. Os códigos de serviço, município, retenção, regime e percentual total de tributos disponíveis no XML preenchem a configuração para revisão. O percentual do Simples não é convertido em alíquota ISS. O código do serviço da venda continua prevalecendo quando informado, como nas emissões de homologação.
- A primeira seleção de produção e cada nova nota de referência exigem salvar a configuração. A série e a próxima DPS de produção são calculadas pelo servidor. Reservas atômicas também conferem a referência dentro da transação, impedindo retrocesso e colisões por importação concorrente.
- Cada emissão real exige marcar a conferência e clicar **Emitir NFS-e em produção**. API e banco exigem `EMITIR EM PRODUCAO`; a confirmação de homologação não serve para produção. A consulta usa apenas GET e confere ambiente, emitente, identificador e conteúdo da DPS original no retorno.
- O histórico de produção não tem a ação de limpar testes. Limpeza/restauração continuam restritas à homologação no servidor.
- O cartão do A1 destaca CNPJ e validade. Arquivo e senha aparecem ao cadastrar/substituir; remoção e substituição só são aplicadas ao salvar. Cancelar a alteração preserva o certificado salvo.
- A confirmação de pedido no WhatsApp continua preparando um rascunho; a seleção de produção não habilita emissão automática por WhatsApp.

Validação local: testes de sequência e concorrência no banco PGlite, isolamento entre ambientes, confirmação por ambiente, XSD da DPS de produção assinada com certificado sintético, retorno/consulta simulados, e compilação da aplicação. Nenhum POST real de produção foi executado.
