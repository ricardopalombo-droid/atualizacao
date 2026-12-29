# Consultas de cadastro e referências fiscais

Clientes e fornecedores usam o mesmo botão de busca CNPJ das empresas. A consulta preenche apenas os campos retornados, incluindo endereço estruturado e código IBGE quando disponível. Quando a fonte retorna cidade e UF sem o código IBGE, a consulta completa o código usando uma correspondência exata e única na lista local oficial. Não usa código SIAFI como IBGE nem procura municípios por aproximação. Campos ausentes permanecem para revisão manual; CPF não é consultado por esse serviço. Nenhum regime ou percentual de imposto é inferido da consulta.

Os campos de município de clientes/fornecedores e configuração fiscal permitem buscar nome, UF ou código IBGE, selecionando o código de sete dígitos. Usa a lista local de `public/fiscal/municipios-ibge.json`, também utilizada pelo DANFSe. Fonte: [API oficial do IBGE](https://servicodados.ibge.gov.br/api/docs/localidades).

Os cadastros de serviços têm listas pesquisáveis de código nacional (338 opções), item LC116 (201) e NBS final de nove dígitos (917). A escolha do código nacional preenche o item LC116 correspondente. NBS permanece uma escolha independente para revisão do enquadramento; não foi criada uma correspondência automática entre serviço e NBS. Campos existentes e preenchimento manual continuam disponíveis.

Fonte das listas: [Anexo B da documentação oficial da NFS-e](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx), v1.01 de 22/01/2026, com NBS 2.0. `scripts/generate-fiscal-catalogs.py` baixa o anexo oficial e gera `public/fiscal/catalogos-servicos.json` (requer Python e openpyxl). A origem e a versão constam no JSON. A consulta funciona sem depender do serviço externo a cada pesquisa. Não determina alíquota, incidência ou habilitação municipal.

A lista de serviço nacional e NBS também está disponível na configuração fiscal; a seleção de municípios aparece na preparação do endereço do tomador. As opções são referências para conferência, não novas regras de emissão.
