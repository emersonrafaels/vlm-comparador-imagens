# Imagens de exemplo

Seis pares de antes e depois para testar o comparador: três de obras e três de ATMs. **São imagens sintéticas**, renderizadas em 3D, não fotos reais. Agência, banco e textos são fictícios. As datas gravadas nos arquivos também são inventadas.

Servem para testar o fluxo e o texto do pedido. Para medir a qualidade da análise, use também fotos reais: elas têm sujeira, desfoque, pessoas e objetos que estas não têm.

```bash
python main.py --compare exemplos/atms/atm_pintura_antes.jpg exemplos/atms/atm_pintura_depois.jpg --prompt "A pintura foi concluída?"
python main.py --compare exemplos/relatorio_obras.pdf
```

`relatorio_obras.pdf` e `relatorio_atms.pdf` trazem os mesmos pares com legenda, para testar a extração de imagens do PDF.

## Gabarito

O que mudou de verdade em cada par. A coluna **Pendência** é o teste mais útil: algo que continua ruim no depois e que uma boa análise deve apontar.

Em todos os pares mudam também o ângulo e a luz, que não devem contar como mudança. Em `fachada_agencia` e `sala_interna` quase tudo mudou, então o app avisa que não alinhou as fotos: use o modo lado a lado.

### Obras

| Par | O que mudou | Pendência |
|---|---|---|
| `fachada_agencia` | Parede rebocada e pintada, com faixa verde embaixo; pichações removidas; letreiro novo; porta de enrolar enferrujada trocada por vitrine; tapume trocado por porta de vidro; calçada nova; entulho e sacos de lixo retirados; dois vasos e um capacho colocados | A caixa do medidor, à direita, continua enferrujada |
| `sala_interna` | Paredes rebocadas e pintadas, com faixa verde à esquerda; piso de porcelanato e rodapé; fios soltos e lâmpada pendurada trocados por luminária; ar-condicionado instalado; janela pintada; materiais e entulho retirados; mesa, monitor, cadeira e vaso colocados | A caixa elétrica da direita continua sem tampa, com fios expostos |
| `acesso_rampa` | Degraus quebrados refeitos, com faixa amarela na borda; rampa com corrimão duplo; corrimão na escada; piso tátil; placa de acessibilidade; parede repintada; calçada refeita, sem buracos | O trecho de calçada à esquerda não foi trocado e continua trincado |

### ATMs

| Par | O que mudou | Pendência |
|---|---|---|
| `atm_pintura` | Mesmo terminal repintado na mesma cor, agora viva; ferrugem, riscos e lascas eliminados; dois adesivos removidos | Nenhuma: o serviço está completo |
| `atm_sala_dois_terminais` | Os dois terminais passam de bege para verde; ferrugem, adesivo e pichações removidos; parede pintada, com faixa verde no alto; piso limpo; divisórias translúcidas instaladas; o terminal da direita volta a ligar | O terminal da direita continua com a tela trincada e tem um risco novo na porta |
| `atm_painel_teclado` | Teclado renovado, com a tecla 9 reposta e números legíveis; protetor de teclado instalado; leitor de cartão danificado trocado, com a luz acesa; etiquetas refeitas; adesivo removido; painel e laterais repintados | Nenhuma: o serviço está completo |

## Pedidos para experimentar

- "A pintura do ATM foi concluída? Liste o que ainda falta."
- "O serviço pode ser aprovado? Aponte qualquer defeito que continua no depois."
- "Compare os dois terminais e diga se receberam o mesmo tratamento."
- "O acesso ficou adequado para cadeirantes? O que mudou?"
