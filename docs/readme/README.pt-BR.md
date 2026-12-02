<h1 align="center">
  <img src="../../resources/build/icon.png" alt="Éter" width="64" valign="middle" /> Éter
</h1>

<p align="center">
  <strong>Orquestração governada de agentes de código.</strong><br/>
  Um coordenador planeja, workers rodam em worktrees isolados e o runtime impõe orçamento, isolamento e segurança, mesmo quando o coordenador tenta pular as regras.
</p>

<p align="center">
  <sub><a href="../../README.md">English</a> · Português (Brasil)</sub>
</p>

---

## O que é o Éter?

O Éter é um fork do [Orca](https://github.com/stablyai/orca), o app desktop para rodar Claude Code, Codex e outros agentes de código em paralelo, cada um no seu próprio worktree. O Éter mantém tudo o que o Orca faz e adiciona uma **camada de política** por cima: em vez de confiar que o agente coordenador vai seguir as instruções, o runtime do Éter decide quais workers podem iniciar, onde podem escrever, o que podem ver e quanto podem gastar.

## O que o Éter adiciona ao Orca

- **Guardas de runtime que o coordenador não consegue contornar** _(em andamento)_: todo lançamento de worker passa por um portão de admissão, venha ele de um plano ou de uma chamada direta a `worker-start`.
- **Segurança em profundidade além dos worktrees**:
  - contenção de caminhos que resolve symlinks e junctions NTFS e protege `.git`, `.husky` e `orca.yaml`;
  - verificação não destrutiva de workers read-only (fingerprints de arquivos, nunca um `git checkout` ou `git restore` global);
  - sanitização de variáveis de ambiente por provedor, para que um worker Codex nunca veja a `ANTHROPIC_API_KEY` e vice-versa;
  - flags de contenção por CLI, com o rótulo honesto `untrusted_cli_containment` para CLIs sem sandbox verificado.
- **Orçamento e telemetria**: um banco próprio, o `eter-policy.db` (separado do `orchestration.db` do Orca), registra decisões de despacho, consumo e revisões, com segredos redigidos antes de qualquer coisa chegar ao disco.
- **Qualidade de vida**: o tema escuro Sinestro para o app e o terminal, dicas de cota e presets de tier no seletor de agentes e uma sidebar mais enxuta.

## Status

O Éter é um MVP em desenvolvimento ativo. Ainda não há downloads prontos; compile a partir do código-fonte.

| Fase | Escopo                                                                                                  | Status       |
| ---- | ------------------------------------------------------------------------------------------------------- | ------------ |
| 0    | Fundação do thin fork, seam guard, overlay de marca, `eter-policy.db`                                   | Concluída    |
| 1    | Guardas de runtime, segurança de workspace e read-only, sanitização de ambiente, orçamento e telemetria | Em andamento |
| 2    | Triagem adaptativa, planos estruturados (`plan-submit`), roteamento cooperativo, fluxo natural no chat  | Planejada    |
| 3    | Portão de checagens executáveis, revisão verificada, autorreparo e integração final de worktrees        | Planejada    |
| 4    | Sala de aula 2D ao vivo e mini janela flutuante                                                         | Planejada    |
| 5    | Testes ponta a ponta com workers reais e benchmark comparativo                                          | Planejada    |

## Como começar

Requisitos: Node.js 24 e pnpm 12, no Windows, macOS ou Linux.

```bash
pnpm install
pnpm dev                 # roda o app desktop em modo de desenvolvimento
pnpm eter:test:policy    # testes da camada de política do Éter
pnpm eter:check-seams    # confere o orçamento de mudanças no core do Orca
```

## Como o fork se mantém próximo do Orca

O Éter é um _thin fork_. Quase todo o código novo fica em pastas exclusivas do Éter (`src/packages/eter-orchestrator-policy`, `src/main/eter`, …), a troca de nome é aplicada por um overlay de marca (`pnpm eter:apply-brand`) e as mudanças nos arquivos do próprio Orca ficam limitadas a uma lista fechada de no máximo **20 arquivos de costura**, verificada por `pnpm eter:check-seams`. Isso mantém barato trazer as atualizações do upstream:

```bash
git fetch upstream
git merge upstream/main
```

## Créditos e licença

O Éter é construído sobre o [Orca](https://github.com/stablyai/orca), da Stably AI. Os dois são distribuídos sob a licença MIT; o aviso de copyright do Orca é mantido em [LICENSE](../../LICENSE).
