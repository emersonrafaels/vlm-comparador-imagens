# Imagens de exemplo

Seis comparações de antes e depois para testar o comparador: três de obras e três de ATMs. `atm_pintura` tem também duas fotos do durante. **São imagens sintéticas**, renderizadas em 3D, não fotos reais. Agência, banco e textos são fictícios. As datas gravadas nos arquivos também são inventadas.

Servem para testar o fluxo e o texto do pedido. Para medir a qualidade da análise, use também fotos reais: elas têm sujeira, desfoque, pessoas e objetos que estas não têm.

```bash
python main.py --compare exemplos/atms/atm_pintura_antes.jpg exemplos/atms/atm_pintura_depois.jpg --prompt "A pintura foi concluída?"
python main.py --compare exemplos/relatorio_obras.pdf
```

Os PDFs trazem as mesmas fotos com legenda, para testar a extração de imagens e a formação dos grupos:

- `relatorio_obras.pdf` e `relatorio_atms.pdf`: três grupos de duas fotos cada.
- `relatorio_atms_etapas.pdf`: um grupo de quatro fotos (antes, dois durantes e pós) e um de duas (antes e pós). O certo é o app formar exatamente esses dois grupos.
- `relatorio_atendimento_atm.pdf`: relatório de atendimento em 7 páginas, com uma foto embaixo da outra e três seções: Antes, Durante a pintura e Pós-pintura. Cada seção tem as fotos do hall, do ATM, do frontal e da lateral. O certo são quatro grupos de três fotos, um por vista: 1, 5 e 9 (hall); 2, 6 e 10 (ATM); 3, 7 e 11 (frontal); 4, 8 e 12 (lateral).

## Lote de avaliação

A pasta [lote_avaliacao/](lote_avaliacao/GABARITO.md) tem três PDFs de ATM para medir a qualidade do modelo, um fácil, um médio e um difícil, com gabarito próprio e pontuação. Envie os três na seção **Backtest** e use **Nova rodada** para testar outro modelo. No difícil, as mudanças são discretas e uma das vistas não mudou nada.

## Gabarito

O que mudou de verdade do antes ao depois. A coluna **Pendência** é o teste mais útil: algo que continua ruim no depois e que uma boa análise deve apontar.

Em todas as comparações mudam também o ângulo e a luz, que não devem contar como mudança. Em `fachada_agencia` e `sala_interna` quase tudo mudou, então o app avisa que não alinhou as fotos: use o modo lado a lado.

### Obras

| Comparação | O que mudou | Pendência |
|---|---|---|
| `fachada_agencia` | Parede rebocada e pintada, com faixa verde embaixo; pichações removidas; letreiro novo; porta de enrolar enferrujada trocada por vitrine; tapume trocado por porta de vidro; calçada nova; entulho e sacos de lixo retirados; dois vasos e um capacho colocados | A caixa do medidor, à direita, continua enferrujada |
| `sala_interna` | Paredes rebocadas e pintadas, com faixa verde à esquerda; piso de porcelanato e rodapé; fios soltos e lâmpada pendurada trocados por luminária; ar-condicionado instalado; janela pintada; materiais e entulho retirados; mesa, monitor, cadeira e vaso colocados | A caixa elétrica da direita continua sem tampa, com fios expostos |
| `acesso_rampa` | Degraus quebrados refeitos, com faixa amarela na borda; rampa com corrimão duplo; corrimão na escada; piso tátil; placa de acessibilidade; parede repintada; calçada refeita, sem buracos | O trecho de calçada à esquerda não foi trocado e continua trincado |

### ATMs

| Comparação | O que mudou | Pendência |
|---|---|---|
| `atm_pintura` | Mesmo terminal repintado na mesma cor, agora viva; ferrugem, riscos e lascas eliminados; dois adesivos removidos | Nenhuma: o serviço está completo |
| `atm_sala_dois_terminais` | Os dois terminais passam de bege para verde; ferrugem, adesivo e pichações removidos; parede pintada, com faixa verde no alto; piso limpo; divisórias translúcidas instaladas; o terminal da direita volta a ligar | O terminal da direita continua com a tela trincada e tem um risco novo na porta |
| `atm_painel_teclado` | Teclado renovado, com a tecla 9 reposta e números legíveis; protetor de teclado instalado; leitor de cartão danificado trocado, com a luz acesa; etiquetas refeitas; adesivo removido; painel e laterais repintados | Nenhuma: o serviço está completo |

### Etapas de `atm_pintura`

| Foto | O que mostra |
|---|---|
| `antes` | Pintura desbotada, com ferrugem, riscos e dois adesivos |
| `durante_1` | Superfície lixada, com massa e fundo cinza; ferrugem e adesivos já removidos; letreiro, tela e teclado cobertos com papel e fita azul; lona, lata e blocos de lixa no chão |
| `durante_2` | Primeira demão verde, ainda falhada, com o fundo aparecendo; as mesmas proteções; bandeja e rolo no chão |
| `depois` | Pintura verde uniforme, faixa clara na porta, proteções e material retirados |

O papel, a lona e as ferramentas são preparo do serviço: devem aparecer na descrição das etapas, não como mudança do ATM.

### Vistas de `relatorio_atendimento_atm.pdf`

É o mesmo terminal e a mesma pintura de `atm_pintura`. Do antes ao pós, a ferrugem, os riscos e os adesivos somem e o gabinete fica verde uniforme. O durante mostra a primeira demão falhada, a proteção de papel e a lona. No hall e na lateral aparecem também os cones, só no durante. Cadeiras, lixeira, cartazes, piso e paredes não mudam. Não há pendência.

## Pedidos para experimentar

- "A pintura do ATM foi concluída? Liste o que ainda falta."
- "O que foi feito em cada etapa da pintura? Alguma etapa ficou sem registro?"
- "O serviço pode ser aprovado? Aponte qualquer defeito que continua no depois."
- "Compare os dois terminais e diga se receberam o mesmo tratamento."
- "O acesso ficou adequado para cadeirantes? O que mudou?"
