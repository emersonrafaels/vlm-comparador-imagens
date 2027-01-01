# Comparador de Imagens

Recebe duas ou mais imagens do mesmo lugar (antes, durante e depois) ou um PDF com fotos, mais um pedido em texto, e usa um modelo de visão para dizer **o que mudou**. O painel mostra a resposta, marca cada mudança na foto e traz um comparador visual.

Nasceu do Atest.AI: aproveita o painel em React (visual, navegação, visualizador, tour, exportações) e as bibliotecas de chamada a modelos e de imagem.

A documentação do produto (como a comparação funciona, agentes e prompts, leitura do resultado, backtest e operação) está em [docs/index.html](docs/index.html): baixe o projeto e abra o arquivo no navegador.

## Como rodar

```bash
python -m venv .venv
.venv\Scripts\activate             # Linux e macOS: source .venv/bin/activate
pip install -r requirements.txt
copy config\.secrets.toml.example config\.secrets.toml    # e preencha a chave do provedor
python main.py                     # http://localhost:8010
```

Sem chave, `python main.py --simulated` abre o painel em **modo simulado**: nenhum modelo é chamado, as marcações vêm de uma diferença de pixels e os textos são de demonstração. Serve para conhecer a tela, não para avaliar resultados.

Pelo terminal, com o resultado em JSON:

```bash
python main.py --compare antes.jpg depois.jpg --prompt "A pintura foi concluída?"
python main.py --compare relatorio.pdf
```

Uma pasta inteira de PDFs e fotos, com o resultado em Excel (aparece também na seção Backtest do painel):

```bash
python main.py --backtest C:\relatorios\dezembro                    # grava em output/lotes/
python main.py --backtest C:\relatorios\dezembro --output base.xlsx --prompt "A pintura foi concluída?"
```

Em [exemplos/](exemplos/README.md) há seis comparações prontas (obras e ATMs, imagens sintéticas), uma delas com fotos do durante, quatro PDFs e o gabarito do que mudou em cada um.

O painel já vai compilado em `panel/dist`. Para mexer nele: `cd panel && npm ci && npm run dev` (com o `main.py` rodando) e, no fim, `npm run build`.

## O que dá para fazer

- **Enviar** de 2 a 6 fotos do mesmo lugar, fotos de vários lugares ou PDFs. Do PDF saem as fotos na ordem de leitura, com a legenda e a página; um título de seção ("Antes", "Durante a pintura", "Pós-pintura") vale para todas as fotos até o próximo. Se o PDF não tem fotos (planta, tela exportada), cada página vira uma imagem.
- **Formar os grupos**: cada um tem o antes, o depois e, se houver, fotos do durante, e o tamanho pode variar no mesmo PDF. Automático (pelas legendas e seções do PDF; quando elas não bastam, o modelo olha as imagens), em sequência (de duas em duas, de três em três…) ou à mão.
- **Perguntar** com um pedido pronto (o que mudou, serviço executado, danos, avanço de obra, itens, documento) ou com texto livre, e **analisar de novo** sem reenviar os arquivos: o botão no topo abre o pedido e, se um grupo saiu errado, o ajuste dos grupos.
- **Conferir o que foi lido**: a aba "Imagens e pedido" mostra, só para leitura, o pedido, os grupos e as fotos na ordem do documento, com seção, legenda e página.
- **Mostrar só o que interessa**: cada parte da página recolhe e expande pelo título, ou todas de uma vez em "Recolher tudo". Tudo começa expandido, e a escolha fica lembrada no navegador.
- **Saber se o serviço foi executado**: cada grupo recebe um parecer (executado, parcial, não executado, não dá para confirmar), com o motivo e as pendências.
- **Backtest**: uma pasta com vários PDFs, o mesmo pedido para todos, a execução ao vivo e uma base em Excel no fim. Dá para repetir com outro modelo ou pedido e comparar as rodadas (veja abaixo).
- **Comparar com os olhos**: lado a lado com zoom sincronizado, cortina, sobreposição, alternância e mapa de diferenças, com tela cheia.
- **Ler as mudanças** com tipo, relevância, confiança e o lugar na foto, separadas do que é só ângulo ou luz.
- **Exportar** em PDF, HTML ou JSON e acompanhar volume, custo e tempo na seção Operação.

## Como funciona

| Etapa | O que faz | Usa modelo |
|---|---|---|
| Grupos | Junta as imagens do mesmo lugar e põe em ordem: antes, durante e depois | Rápido, só no automático com 3 ou mais imagens e quando as legendas não bastam |
| Alinhamento | Ajusta uma foto ao enquadramento da outra e mede a diferença de pixels, do antes ao depois e em cada etapa (OpenCV) | Não |
| Comparação | Um pedido por grupo, com todas as fotos dele e o seu texto. Com três ou mais, a resposta traz também o que aconteceu em cada etapa | Principal |
| Síntese | Conclusão do conjunto, quando há mais de um grupo | Rápido |

O limite de fotos por grupo é `max_group_images`, em `config/settings.toml`. Cada foto a mais aumenta o custo do pedido.

Se um grupo falha, os outros continuam. Sem pontos em comum suficientes entre as fotos, o painel avisa que não alinhou e o modo certo é o lado a lado. O mapa de diferenças mede pixels: sombra, reflexo e pessoas também aparecem nele.

## Backtest

Na seção **Backtest**, o envio tem quatro passos:

1. **Relatórios**: use **Escolher arquivos** (PDFs e imagens, um ou vários) ou **Escolher pasta** (as subpastas entram também), ou arraste tudo para a tela. Dá para somar várias escolhas.
2. **Pedido e modelo**: o pedido vale para todos os relatórios. Provedor, modelos e esforço são deste backtest e não mudam os da Análise.
3. **Reaproveitamento**: usar as respostas guardadas, sem custo quando fotos, pedido e modelo são os mesmos, ou chamar o modelo de novo.
4. **Revisar e executar**: o resumo e o que falta resolver.

Cada relatório abre como qualquer comparação, com o comparador visual.

- **Cada PDF** vira um relatório.
- **As fotos de uma mesma pasta** viram um relatório só, com até `max_images` fotos; dentro dele, os grupos por local são formados como na análise avulsa. As fotos escolhidas uma a uma formam juntas o relatório "Fotos avulsas". Para um relatório por atendimento, separe as fotos em uma pasta para cada um. Nomes com o momento (`hall_antes.jpg`, `hall_depois.jpg`) ajudam a acertar a ordem.

- Um arquivo com problema não para os outros e continua na base, com o motivo da falha.
- Dá para parar, continuar e repetir só o que falhou. O que está pronto não é refeito nem cobrado de novo. Se o servidor cair, a rodada fica "Parou no meio" até alguém continuar.
- Depois do envio, a página pode ser fechada: a execução segue no servidor.
- Se um relatório saiu errado, abra-o e use **Analisar de novo**; a linha dele na rodada e na base é atualizada.

Durante a execução, a tela mostra em que etapa está cada relatório, o tempo e a previsão, as chamadas ao modelo numa linha do tempo, os tokens, o custo e o log. Tudo fica gravado, inclusive do que roda pelo terminal.

**Nova rodada** analisa os mesmos relatórios com outro pedido ou outro modelo, sem enviar nada de novo, e **Comparar rodadas** põe duas lado a lado: configuração, pareceres, custo, tempo e os relatórios em que o parecer mudou. Duas rodadas que concordam podem errar juntas: a comparação não mede acerto.

O parecer do relatório é calculado a partir do parecer de cada grupo, sem passar pelo modelo:

| Grupos do relatório | Parecer do relatório |
|---|---|
| Todos executados | Executado |
| Todos não executados | Não executado |
| Algum parcial, ou executados e não executados misturados | Parcial |
| Nos outros casos, com algum grupo sem confirmação ou com falha | Não dá para confirmar |

A **base em Excel** tem quatro abas: Resumo, Relatórios (uma linha por PDF ou pasta de fotos), Grupos (uma por local comparado) e Mudanças (uma por mudança). A coluna **Conferir?** marca o que precisa do olhar de uma pessoa: não deu para confirmar, houve falha, as fotos podem não ser do mesmo lugar, a ordem parece errada ou a confiança é baixa. Custos ficam só no painel.

São analisados `parallel_pdfs` relatórios ao mesmo tempo, cada um com até `parallel_pairs` grupos: 2 × 3 = 6 chamadas simultâneas no padrão. Se o provedor recusar por limite de uso, baixe esses números em `config/settings.toml`. O limite é de `max_batch_files` relatórios por backtest, e roda uma rodada de cada vez.

## Configuração

- `config/settings.toml`: modelos, limites, porta, preços e provedores. Qualquer chave aceita variável de ambiente, por exemplo `COMPARADOR_MODELS__MAIN="anthropic:claude-sonnet-5-6"`.
- `config/prompts.toml`: instruções do modelo e os pedidos prontos. Ao mudar uma instrução, mude também `version`, que fica gravada em cada análise.
- `config/.secrets.toml`: chaves, fora do git.

O modelo principal padrão, `claude-opus-5-6`, **exige retenção de dados de 30 dias** na Anthropic. Se a sua organização usa retenção zero, troque para `claude-opus-5-5`.

## Dados e segurança

As imagens enviadas, os resultados e o banco SQLite ficam em `data/`, fora do git, e as bases geradas pelo terminal, em `output/lotes/`. Na análise, as imagens vão para o provedor escolhido. O painel **não tem login** e só atende na própria máquina (`127.0.0.1`); não abra para a rede sem proteção na frente.

## Estrutura

```
main.py            painel e linha de comando
comparador/        ingest (arquivos e PDF), alignment (encaixe e pixels), analysis (etapas), batch (backtest),
                   spreadsheet (base em Excel), llm, runs, store, api
config/            configuração, prompts e chaves
libs/              llm_gateway (provedores), imaging (PDF e imagem), obslog (log)
panel/             painel em React; dist/ é a versão compilada
tests/             testes (não chamam modelo)
```

Testes: `pytest` e `ruff check .`
