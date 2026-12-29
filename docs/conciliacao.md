# Conciliação por pares

A tela usa pares de cartões com o movimento bancário, o lançamento do PalSys e a ação de confirmar o vínculo. O fluxo foi inspirado nas funções observadas na conta do Conta Azul indicada pelo proprietário; dados dessa conta não foram importados ou alterados.

- Resumo de saldo no PalSys, créditos e débitos pendentes e quantidade de movimentos. O saldo financeiro usa baixas registradas, e não soma novamente movimentos do extrato.
- Abas Pendentes, Conciliados e Arquivados; filtros Todos/Recebimentos/Pagamentos, busca por descrição, data ou valor, ordenação e paginação de 20 movimentos.
- Uma sugestão exata única pode ser apresentada no cartão. Empates exigem escolha manual. Uma sugestão próxima única é apresentada com destaque da diferença; não é conciliada sem conferir o tratamento da diferença.
- Buscar lançamento mostra títulos em aberto de outros meses e baixas existentes compatíveis. Categorias, cliente/fornecedor e centro de custo são exibidos no par. Editar reutiliza o editor financeiro e suas proteções de títulos com baixas/vendas.
- Novo lançamento cria o título, registra a baixa pelo valor/data/conta do extrato e concilia em um único comando. Categoria e demais referências são validadas no servidor; uma falha não grava um título órfão.
- Ajustar diferença permite baixa parcial, mantendo o saldo, ou quitação com ajuste justificado. O banco mantém o valor real do extrato; diferença e motivo ficam na baixa.
- Seleção em lote de até 50 pares, apenas com valores iguais, com conferência dos pares antes de confirmar. Um título ou movimento não pode se repetir no lote. Todos os comandos são aplicados antes de um único commit com controle de versão; qualquer falha impede o lote inteiro.
- Arquivar um movimento pendente não cria baixa. Restaurar devolve à lista. Movimentos arquivados não podem ser conciliados até serem restaurados. Desvincular uma conciliação mantém a baixa e permite vinculá-la novamente sem duplicação.

Não implementa transferência entre contas, divisão de um movimento entre vários títulos ou repetição de lançamento a partir da conciliação. Nenhum vínculo é confirmado automaticamente pela sugestão. As importações continuam disponíveis na própria tela.

## Limpar os testes fiscais

Em Configuração fiscal, **Limpar testes de homologação** arquiva reversivelmente as tentativas da empresa selecionada. Não exclui XMLs, não cancela notas na SEFIN, não modifica cadastros, certificado, notas importadas, recebíveis ou vendas e não reinicia a numeração DPS. **Restaurar histórico** recupera a exibição dos registros. DPS preparadas sem envio passam a substituídas, evitando envio tardio após a limpeza. Operações em preparação/processamento ou com resultado incerto precisam ser resolvidas antes.

A limpeza opera somente na tabela dedicada à homologação, com sessão, escopo da empresa/assinante, mesma origem e confirmação explícita no comando. Atualizações usam também status e versão temporal anteriores como condição para evitar ocultar uma operação que acabou de começar a ser transmitida. Não requer migração de banco.

## Próximo teste: WhatsApp e IA

1. Usar o WhatsApp já vinculado à empresa para enviar `PEDIR NOTA` à central PalSys.
2. Em outra mensagem, pedir uma nota de serviços administrativos sem informar todos os dados.
3. Conferir se o assistente pede os dados faltantes, especialmente CPF/CNPJ do tomador, valor, competência e vencimento. Responder apenas com os dados reais desejados para o teste.
4. Conferir o resumo. Corrigir um campo e verificar se o código de confirmação muda. Confirmar somente o resumo revisado com `CONFIRMAR código`.
5. Em Notas de serviço, atualizar os rascunhos do WhatsApp e conferir o pedido da empresa correta. A confirmação na conversa não transmite NFS-e.
6. Preparar a DPS de homologação a partir do pedido confirmado, conferir o tomador/endereço e confirmar o envio no painel. A numeração segue após os testes anteriores; não reutilizar números.

O teste real depende da mensagem enviada pelo titular do WhatsApp vinculado. Testes automatizados de extração/fluxo não comprovam, isoladamente, a entrega do webhook ou a resposta da IA no canal real.
