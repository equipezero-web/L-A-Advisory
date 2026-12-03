# Store Royal — homologação de responsividade móvel

## Escopo da alteração
Camada CSS adicional `assets/royal-mobile-universal.css` carregada após as folhas existentes, sem modificar preços, autenticação, carrinho, estoque ou checkout. Direcionada a smartphones pequenos/grandes em orientação retrato e paisagem, inclusive aparelhos Android e iOS.

## Matriz mínima de validação
- **280 e 320 CSS px (retratos compactos):** marca, busca, carrinho e menu sem sobreposição; catálogo legível; 1 card no carrossel até 319 px.
- **360, 375 e 390 CSS px:** dois cards no carrossel, swipe horizontal dentro do catálogo, nunca da página inteira; títulos e preços legíveis.
- **414, 430 e 480 CSS px:** campos e botões inteiros; filtros acessíveis; barra de navegação não cobre conteúdo.
- **768–1023 CSS px em paisagem:** sem rolagem horizontal na página; conteúdo pode rolar dentro de faixas e tabelas largas.
- **iOS Safari e Chrome Android:** ao focar busca ou checkout, teclado não deve cobrir o campo; input mínimo de 16 px para evitar zoom involuntário no Safari; safe area respeitada.
- **Zoom de 200% e texto ampliado:** verificar que controles não se tornam inalcançáveis e que não há texto sobreposto.

## Fluxos críticos a validar em dispositivo
1. Abrir a home, expandir e recolher pesquisa móvel, acessar o menu e navegar pelas categorias.
2. Percorrer carrosséis por arraste e por botão; selecionar produto e abrir a página de detalhes.
3. Selecionar variações, ajustar quantidade, adicionar ao carrinho e visualizar preço/frete.
4. Abrir checkout e interagir com campos; rolar até o botão final sem travamento.
5. Abrir/cancelar login e perfil, visualizar pedidos; reabrir depois de fechar.
6. Como administrador, acessar painel, filtros, produtos e formulário de edição, garantindo rolagem do modal e das listas internas.
7. Virar o celular durante cada fluxo e repetir com teclado aberto.
8. Regressão em desktop (>=1024 CSS px): manter 5 cards por faixa, filtros laterais e layout existentes.

## Critério de aceite
Nenhum conteúdo essencial deve ser cortado; componentes interativos permanecem utilizáveis, navegação horizontal ocorre somente em carrosséis/tabelas previstas, sem impacto nos fluxos financeiros.

**Nota:** CSS responsivo não significa compatibilidade comprovada com todos os modelos de telefone. É necessário executar os testes em navegadores/dispositivos reais, inclusive com diferentes tamanhos de fonte.
