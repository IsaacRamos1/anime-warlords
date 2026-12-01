# Changelog — Anime Warlords

Todas as mudanças notáveis do projeto seguem [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [v1.2.0] — 2026-12-01
### Adicionado
- **Prédios / Renda Passiva (desbloqueia no Nível 5):** Mina de Ouro, Taverna da Guilda e Santuário de Cristais acumulando Ouro e Diamantes por até 12h offline, com coleta em 1 clique.
- **Metas Dinâmicas por Etapas (`Missões → Metas`):** 6 objetivos escaláveis (Invocações, Batalhas, Nível, Fusões, Prédios e Coleção) que aumentam meta e recompensa automaticamente a cada etapa concluída.
- **Revelação por Voz 6★ no Gacha:** ao tirar uma 6★ Mítica, entra um card de suspense com a legenda enquanto a voz em japonês toca primeiro, revelando a carta no Spotlight 0,5s após o término do áudio.
- **Filtros na Coleção:** filtro rápido por Elemento e por Estrelas (1★–6★).
- **Diagrama visual SVG das Vantagens Elementais** nas Opções.
### Melhorado
- **Pop-ups (toasts) sem acúmulo:** novos avisos substituem o anterior em vez de empilhar na tela.

## [v1.1.1] — 2026-12-01
### Adicionado
- **Asset Bundle (`assets/bundle.pak`) + Carregador em memória (`js/assets.js`):** todas as imagens e vozes empacotadas em um único arquivo binário ofuscado (`3,51 MB`) com tela de carregamento inicial, mantendo as pastas `assets/images/` e `assets/voices/` protegidas fora do GitHub enquanto o GitHub Pages carrega 100% dos recursos.

## [v1.1.0] — 2026-12-01
### Adicionado
- **Animação cinematográfica de invocação (Gacha)** em 3 atos: céu estrelado, círculo mágico rúnico, estrela cadente, 24 partículas + ondas de choque, tremor de tela em 5★/6★, áudio sincronizado, Spotlight de revelação e botão `Pular`.
- **Vozes exclusivas em japonês para 6★ Míticas** (Hikari, Raika e Seraphina) com botão circular luminoso no canto da arte expandida e atenuação automática da BGM.
- **Borda prismática 6★ intensificada** nos cards, Spotlight e visualizador em tela cheia (`⤢`).
### Alterado
- **Nyx** desabilitada temporariamente; vitrine do Banner Estelar atualizada para Seraphina, Raika e Hikari.
- **Proteção de mídia:** imagens (`assets/images/`) e vozes (`assets/voices/`) removidas do repositório Git e protegidas no `.gitignore` (mantidas apenas localmente).

## [v1.0.0] — 2026-12-01
### Adicionado
- **20 personagens originais (1★ a 6★)** em 5 elementos (Fogo, Água, Natureza, Luz e Trevas), incluindo 2 Healers com mecânicas distintas (cura no alvo mais ferido e cura em grupo + ressurreição).
- **Sistema de Gacha** com **Banner Estelar (1★–6★, garantido em 70 tiros)** e **Recrutamento Clássico (1★–4★)**, animação de invocação e fusão de cópias repetidas.
- **Skills detalhadas** com dano elemental colorido e efeitos ativos na Auto-Batalha (1x / 2x).
- **Campanha por Capítulos** com Capítulo 1 (`1-1` a `1-10`) jogável e mini abas preparadas para Capítulos 2–5.
- **Menu inicial full-bleed** com troca automática do background (crossfade a cada 5s) e visualizador de arte em tela cheia (`⤢`).
- **Ícones SVG autorais**, fontes **Cinzel + Outfit**, **trilha sonora sintetizada (Lobby + Batalha)** via Web Audio API e salvamento automático local (`localStorage`).
