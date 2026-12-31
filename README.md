# Comparador de Imagens

Recebe duas imagens (antes e depois) ou um PDF com fotos, mais um pedido em texto, e usa um modelo de visão para dizer **o que mudou**. O painel mostra a resposta, marca cada mudança na foto e traz um comparador visual.

Nasceu do Atest.AI: aproveita o painel em React (visual, navegação, visualizador, tour, exportações) e as bibliotecas de chamada a modelos e de imagem.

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

Em [exemplos/](exemplos/README.md) há seis pares prontos (obras e ATMs, imagens sintéticas), dois PDFs e o gabarito do que mudou em cada um.

O painel já vai compilado em `panel/dist`. Para mexer nele: `cd panel && npm ci && npm run dev` (com o `main.py` rodando) e, no fim, `npm run build`.

## O que dá para fazer

- **Enviar** duas imagens, várias imagens ou PDFs. Do PDF saem as fotos na ordem de leitura, com a legenda e a página; se ele não tem fotos (planta, tela exportada), cada página vira uma imagem.
- **Formar os pares** de antes e depois: automático (o modelo usa legendas e conteúdo), em sequência (1 com 2, 3 com 4) ou à mão.
- **Perguntar** com um pedido pronto (o que mudou, serviço executado, danos, avanço de obra, itens, documento) ou com texto livre, e perguntar de novo sem reenviar os arquivos.
- **Comparar com os olhos**: lado a lado com zoom sincronizado, cortina, sobreposição, alternância e mapa de diferenças, com tela cheia.
- **Ler as mudanças** com tipo, relevância, confiança e o lugar na foto, separadas do que é só ângulo ou luz.
- **Exportar** em PDF, HTML ou JSON e acompanhar volume, custo e tempo na aba Operação.

## Como funciona

| Etapa | O que faz | Usa modelo |
|---|---|---|
| Pares | Separa as imagens em antes e depois | Rápido, só no automático com 3 ou mais imagens |
| Alinhamento | Ajusta o depois ao enquadramento do antes e mede a diferença de pixels (OpenCV) | Não |
| Comparação | Um pedido por par, com as duas imagens e o seu texto | Principal |
| Síntese | Conclusão do conjunto, quando há mais de um par | Rápido |

Se um par falha, os outros continuam. Sem pontos em comum suficientes entre as fotos, o painel avisa que não alinhou e o modo certo é o lado a lado. O mapa de diferenças mede pixels: sombra, reflexo e pessoas também aparecem nele.

## Configuração

- `config/settings.toml`: modelos, limites, porta, preços e provedores. Qualquer chave aceita variável de ambiente, por exemplo `COMPARADOR_MODELS__MAIN="anthropic:claude-sonnet-5-6"`.
- `config/prompts.toml`: instruções do modelo e os pedidos prontos. Ao mudar uma instrução, mude também `version`, que fica gravada em cada análise.
- `config/.secrets.toml`: chaves, fora do git.

O modelo principal padrão, `claude-opus-5-6`, **exige retenção de dados de 30 dias** na Anthropic. Se a sua organização usa retenção zero, troque para `claude-opus-5-5`.

## Dados e segurança

As imagens enviadas, os resultados e o banco SQLite ficam em `data/`, fora do git. Na análise, as imagens vão para o provedor escolhido. O painel **não tem login** e só atende na própria máquina (`127.0.0.1`); não abra para a rede sem proteção na frente.

## Estrutura

```
main.py            painel e linha de comando
comparador/        ingest (arquivos e PDF), alignment (encaixe e pixels), analysis (etapas), llm, runs, store, api
config/            configuração, prompts e chaves
libs/              llm_gateway (provedores), imaging (PDF e imagem), obslog (log)
panel/             painel em React; dist/ é a versão compilada
tests/             testes (não chamam modelo)
```

Testes: `pytest` e `ruff check .`
