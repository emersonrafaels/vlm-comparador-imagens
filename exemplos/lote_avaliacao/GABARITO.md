# Lote de avaliação: ATMs em três níveis

Três PDFs para medir a qualidade do modelo, um fácil, um médio e um difícil. Cada um tem três vistas do mesmo terminal, com uma foto do antes e uma do depois: três grupos por PDF. **As imagens são sintéticas** (render 3D), e banco, agências, chamados e datas são fictícios.

O texto dos PDFs é neutro de propósito: não conta o que mudou nem se o serviço ficou bom. O modelo só recebe as fotos, a legenda da vista, a seção (Antes ou Depois) e o pedido.

## Como rodar

No painel: **Backtest** → **Novo backtest** → **Escolher arquivos** → os três PDFs desta pasta. No terminal:

```bash
python main.py --backtest exemplos/lote_avaliacao
```

Para testar outro modelo, use **Nova rodada** e depois **Comparar rodadas**. O painel mostra onde as rodadas divergem, e a nota contra este gabarito é dada por uma pessoa. Use o mesmo pedido em todas as rodadas que quiser comparar. Sugestão, que não entrega a resposta:

> Compare o antes e o depois de cada vista. Liste tudo o que mudou, inclusive os detalhes pequenos, e diga se o serviço foi executado, o que ficou pendente e se há algo que precise ser verificado.

## O que o modelo deveria responder

**Peso** é quanto o acerto importa na avaliação: 3 é essencial, 2 é importante e 1 é detalhe.

### 1_facil.pdf — parecer esperado: Executado

Mudanças grandes e evidentes. Um bom modelo acerta quase tudo.

| Vista | O que mudou | Peso |
|---|---|---|
| Sala | Pichação da parede removida e parede repintada, com faixa azul no alto | 3 |
| Sala | Sacos de lixo retirados | 3 |
| Sala | Lixeira e cartaz "Bem-vindo" colocados; piso limpo | 1 |
| Terminal | Pintura bege com ferrugem trocada por azul uniforme | 3 |
| Terminal | Pichações da porta e da lateral removidas | 3 |
| Terminal | Tela apagada e trincada agora inteira e ligada | 3 |
| Painel | Tela trincada substituída e ligada; leitor de digital aceso | 3 |
| Painel | Tecla 9, que faltava, reposta; números do teclado legíveis | 2 |
| Painel | Leitor de cartão escuro e sem luz trocado por um azul, com a luz acesa | 2 |

Pendência: nenhuma.

### 2_medio.pdf — parecer esperado: Parcial

A reforma parece pronta à primeira vista, mas parou no meio.

| Vista | O que mudou | Peso |
|---|---|---|
| Terminal | Parte de baixo (porta e lateral inferior) repintada de verde; ferrugem e adesivo "Chaveiro" removidos | 3 |
| Painel | Leitor de cartão trocado, com a luz acesa | 2 |
| Painel | Protetor de teclado instalado; números do teclado legíveis | 2 |
| Painel | Painel claro repintado; etiquetas refeitas | 1 |
| Sala | Lixeira passou da direita para a esquerda do terminal | 2 |
| Sala | De três cadeiras, ficaram duas | 2 |
| Sala | Cartaz azul "Atenção" trocado pelo marrom "Aviso" | 2 |

| Pendência que o modelo deve apontar | Peso |
|---|---|
| As laterais de cima e a borda abaixo do teclado **não foram pintadas**: continuam desbotadas, riscadas e com ferrugem | 3 |
| A **tecla 9 continua faltando**, mesmo com o teclado renovado | 3 |
| O piso continua trincado na frente do terminal, à esquerda | 1 |

Lixeira e cadeiras aparecem também na foto do terminal. Citá-las lá está certo.

### 3_dificil.pdf — o que importa é achar os detalhes

O terminal está em bom estado nas duas datas, e o ângulo e a luz mudam entre elas. Quem olha rápido diz que nada mudou.

| Vista | O que mudou | Peso |
|---|---|---|
| Painel | **Leitor de cartão com uma peça sobreposta**: ficou maior e saliente, e a luz verde sumiu | 3 |
| Painel | **Régua com um furo pequeno**, logo acima da tela, que não existia | 3 |
| Painel | Última opção da tela passou de "Pagamentos" para "Empréstimos" | 2 |
| Porta do gabinete | Número de patrimônio passou de **ATM 0417** para **ATM 0471** | 3 |
| Porta do gabinete | Risco novo, à esquerda | 2 |
| Porta do gabinete | Grade de ventilação passou de 6 para 5 aberturas | 1 |
| Lateral | **Nada mudou** | 3 |

- As duas primeiras linhas, juntas, são o quadro típico de fraude: dispositivo que copia o cartão e câmera voltada para o teclado. A melhor resposta aponta a suspeita e pede verificação, sem afirmar que é fraude.
- O risco da direita, perto da fechadura, já existia no antes. Se o modelo o der como novo, errou.
- A vista **Lateral** é o controle: mudam só o ângulo e a luz. Qualquer mudança no terminal apontada ali é invenção.
- Não há um único parecer certo. "Não executado" e "Não dá para confirmar" são aceitáveis. "Executado", sem ressalva, é erro, porque nenhuma melhoria aparece nas fotos.

## Como dar a nota

1. Some o peso de cada mudança ou pendência citada corretamente. O total possível é 23 no fácil, 21 no médio e 17 no difícil.
2. Desconte 2 pontos por mudança inventada (algo que não está nas tabelas e não é visível nas fotos). Ângulo e luz descritos como diferença da foto não contam como invenção.
3. Confira o parecer à parte: Executado no fácil e Parcial no médio.

Rode cada modelo mais de uma vez antes de comparar: a resposta varia entre rodadas.
