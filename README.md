# PalpiteArena — Bolão Esportivo Colaborativo

**Disciplina:** DIM0547 — Desenvolvimento de Sistemas Web II (2026.2)  
**Instituição:** Universidade Federal do Rio Grande do Norte (UFRN)  
**Docente:** Prof. Francisco Marques Filho

---

## Equipe

| Integrante | Matrícula | GitHub |
|---|---|---|
| **Antonnione Coelho** | `20250041045` | [@antonionne-coelho](https://github.com/antonionne-coelho) |
| **João Marcelo** | `20220030819` | [@MarceloJoao](https://github.com/MarceloJoao) |

---

## O que é o PalpiteArena?

O **PalpiteArena** é uma plataforma web de palpites, desafios 1x1 e bolões esportivos. Os usuários acompanham partidas reais no mural, desafiam amigos ou participam de bolões coletivos com apuração automática e ranking em tempo real:

- **Mural de Partidas & Placar ao Vivo:** exibe jogos dos principais campeonatos (integrado à API pública **TheSportsDB** com conversão automática para o horário de Brasília e suporte a placar ao vivo).
- **Palpites Tradicionais:** pontuação automática ao encerrar a partida (**3 pontos** para placar exato; **1 ponto** para vencedor ou empate correto).
- **Desafios X1 (1 contra 1):** apostas diretas entre dois jogadores (`VITÓRIA MANDANTE`, `EMPATE` ou `VITÓRIA VISITANTE`) com bloqueio de saldo (*escrow*) e comissão automática de **5%** para a Carteira Casa.
- **Bolões de Múltiplas Partidas:** grupos com cota de entrada fixa, comissão de **10%** para a plataforma e prêmio líquido de **90%** (com divisão automática em caso de empate no 1º lugar).
- **Microsserviço Go via gRPC:** comunicação entre serviços via **gRPC / Protocol Buffers v3** para consulta de placares oficiais externos (`ConsultarResultadoPartida`) e envio de notificações por e-mail via Console/SMTP Gmail (`NotificarPalpiteApurado`).

---

## Arquitetura do Sistema

O projeto adota uma arquitetura distribuída composta por dois serviços e um banco de dados relacional:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Cliente / Front-end Web                         │
│            (Interface Dark Mode, Swagger UI, cURL, Postman)             │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTP / REST (JSON + Problem Details)
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                   API Principal — Java 25 + Quarkus                     │
│  • Recursos REST (/usuarios, /partidas, /palpites, /desafios, /boloes)  │
│  • Autenticação JWT (/auth/login, /auth/eu) e Painel Admin              │
│  • Domínio Rico (Palpite, Partida, DesafioX1, Bolao, CarteiraCasa)      │
│  • Persistência JPA / Panache + Migrações Flyway (V1 a V7)              │
│  • Observabilidade SmallRye Health (/q/health/live e /q/health/ready)   │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ JDBC (TCP :5432)                        │ gRPC / HTTP2 (:8081)
                ▼                                         ▼
┌───────────────────────────────┐         ┌───────────────────────────────┐
│     PostgreSQL 17 / Neon      │         │    Microsserviço Go 1.25      │
│  • Tabelas: usuario, time,    │         │  • NotificacaoService (gRPC)  │
│    partida, palpite, bolao,   │         │  • Consulta TheSportsDB API   │
│    desafio_x1, carteira_casa  │         │  • Disparo de E-mails (SMTP)  │
└───────────────────────────────┘         └───────────────────────────────┘
```

### Documentos de Decisão Arquitetural (ADRs)
- [ADR-01 — Responsabilidade do Microsserviço Go e Contrato gRPC](docs/decisoes/ADR-01-responsabilidade-servico-go.md)
- [ADR-02 — Estratégia de Implantação em Nuvem (Render + Neon PostgreSQL)](docs/decisoes/ADR-02-implantacao.md)

---

## No Ar (Produção)

A aplicação está implantada em nuvem no **Render** (via Blueprint [render.yaml](render.yaml)) conectada ao banco PostgreSQL gerenciado no **Neon**:

- **Aplicação Web & API Principal:** https://palpitearena-api.onrender.com
- **Swagger UI (Documentação Interativa):** https://palpitearena-api.onrender.com/q/swagger-ui
- **Contrato OpenAPI 3.1 (YAML):** https://palpitearena-api.onrender.com/q/openapi
- **Health Check (Liveness & Readiness):** https://palpitearena-api.onrender.com/q/health

> **Nota sobre o plano gratuito (Render Free Tier):** A instância hiberna após 15 minutos sem tráfego. A primeira requisição pode levar cerca de **30 a 50 segundos** (*cold start*) até o contêiner iniciar.

### Resumo da Implantação
1. **Infraestrutura como Código:** [render.yaml](render.yaml) na raiz do repositório e imagens publicadas automaticamente no **GitHub Container Registry (GHCR)** via [.github/workflows/ci.yml](.github/workflows/ci.yml).
2. **Banco de Dados e Migrações:** PostgreSQL 17 gerenciado no **Neon**, com as migrações Flyway `V1` a `V7` validadas no startup e via job dedicado `/app/migrar`.
3. **Segurança e Segredos:** credenciais de banco (`DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD`) e de e-mail (`SMTP_*`) configuradas exclusivamente via variáveis de ambiente (`sync: false`), fora do repositório Git.
4. **Resiliência (Degradação Graciosa):** se o microsserviço Go não estiver acessível no ambiente gratuito, o cliente gRPC captura `StatusRuntimeException`, registra o aviso em log e conclui a apuração normalmente sem interromper a transação principal.

---

## Como Rodar Localmente

### Opção 1: Com Docker Compose (Recomendado)

Sobe o banco **PostgreSQL 17**, o **microsserviço Go (`:8081`)** e a **API Java/Quarkus (`:8080`)** com *healthchecks* configurados:

```bash
docker compose up --build
```

Para encerrar e remover os volumes locais:

```bash
docker compose down -v
```

### Opção 2: Em Modo de Desenvolvimento

1. **Suba o banco PostgreSQL:**
   ```bash
   docker compose up -d db
   ```
2. **Inicie o microsserviço Go (Terminal 1):**
   ```bash
   cd services/notificacao
   go run .
   ```
3. **Inicie a API Quarkus com Live Reload (Terminal 2):**
   ```bash
   cd api
   ./gradlew quarkusDev
   ```

### Variáveis de Ambiente

O arquivo [.env.example](.env.example) documenta todas as variáveis aceitas (todas possuem valores padrão seguros para execução local):

| Variável | Descrição | Valor Padrão Local |
|---|---|---|
| `POSTGRES_DB` | Nome do banco PostgreSQL local | `palpitearena` |
| `POSTGRES_USER` | Usuário do banco PostgreSQL | `postgres` |
| `POSTGRES_PASSWORD` | Senha do banco PostgreSQL | `postgres` |
| `DATABASE_URL` | URL JDBC completa (pode apontar para o Neon ou container local) | `jdbc:postgresql://db:5432/palpitearena` |
| `API_PORT` | Porta HTTP da API Quarkus | `8080` |
| `NOTIFICACAO_GRPC_HOST` | Host do microsserviço Go | `notificacao` (`localhost` fora do Docker) |
| `NOTIFICACAO_GRPC_PORT` | Porta TCP gRPC do microsserviço Go | `8081` |
| `SMTP_HOST` / `SMTP_PORT` | Servidor SMTP opcional para envio real de e-mails | `smtp.gmail.com` / `587` |
| `SMTP_USER` / `SMTP_PASS` | Conta e Senha de App para disparo de e-mails reais | *(vazio — usa log no console)* |

---

## Como Testar

### 1. Testes da API Principal (Java / Quarkus)

```bash
cd api
./gradlew test
```

A suíte automatizada cobre:
- **Testes Unitários de Domínio:** `DominioPalpitePartidaTest`, `PartidaApuracaoUnitarioTest`, `DesafioX1DominioTest` e `BolaoDominioTest` (regras de pontuação, bloqueio de saldo, comissão da Carteira Casa e divisão de prêmio em empate).
- **Testes de Integração gRPC:** `NotificadorPalpiteGrpcTest` (comunicação real via stub Protobuf e degradação graciosa quando o servidor Go está indisponível).
- **Testes de Integração CRUD e Persistência:** `CrudIntegracaoTest` (ciclo completo com PostgreSQL + Flyway `V1..V7`).
- **Testes de Contrato HTTP e Problem Details (RFC 9457):** `FluxoApiTest` (status HTTP `201`, `400`, `404`, `409`, `422` e `application/problem+json`).
- **Testes de Arquitetura (ArchUnit):** `ArquiteturaTest` (garante que o pacote `dominio` não dependa de frameworks web ou de infraestrutura).

### 2. Testes do Microsserviço de Notificação (Go)

```bash
cd services/notificacao
go test -v -race ./...
```

---

## Principais Endpoints e Exemplos (`curl`)

> Para testar contra o ambiente em produção no Render, basta substituir `http://localhost:8080` por `https://palpitearena-api.onrender.com`.

### 1. Verificar Saúde do Sistema (`/q/health`)

```bash
curl -i http://localhost:8080/q/health
```

### 2. Criar Usuário e Autenticar (`POST /usuarios` e `POST /auth/login`)

```bash
curl -i -X POST http://localhost:8080/usuarios \
  -H "Content-Type: application/json" \
  -d '{"nome": "João Silva", "email": "joao.silva@ufrn.br"}'
```

### 3. Finalizar Partida e Acionar Apuração + Notificação gRPC (`PATCH /partidas/{id}/resultado`)

```bash
curl -i -X PATCH http://localhost:8080/partidas/1/resultado \
  -H "Content-Type: application/json" \
  -d '{"golsMandante": 2, "golsVisitante": 1}'
```

### 4. Consultar Ranking de Jogadores (`GET /usuarios/ranking`)

```bash
curl -i "http://localhost:8080/usuarios/ranking?modalidade=DESAFIOS"
```

### 5. Exemplo de Erro Padronizado (RFC 9457 — `application/problem+json`)

```bash
curl -i -X POST http://localhost:8080/usuarios \
  -H "Content-Type: application/json" \
  -d '{"nome": "", "email": "email-invalido"}'
```

---

## Estrutura do Repositório

```
PalpiteArena/
├── .github/workflows/ci.yml        # Pipeline CI/CD (Java, Go, Buf, Docker Compose e GHCR)
├── api/                            # API Principal (Java 25 + Quarkus + Flyway V1..V7)
│   ├── Dockerfile                  # Build multi-stage com usuário não-root
│   └── src/main/
│       ├── java/.../palpitearena/  # Pacotes: dominio, aplicacao, infraestrutura e web
│       └── resources/              # application.properties, db/migration e Front-end Web
├── docs/decisoes/                  # ADRs (ADR-01 gRPC/Go e ADR-02 Implantação Render/Neon)
├── protos/                         # Contrato Protocol Buffers v3 (buf.yaml + notificacao.proto)
├── services/notificacao/           # Microsserviço em Go 1.25 (gRPC + TheSportsDB + SMTP)
│   ├── Dockerfile                  # Build multi-stage com imagem final distroless
│   └── internal/                   # Pacotes: dominio, grpc e infra
├── docker-compose.yml              # Orquestração local completa (db + notificacao + api)
└── render.yaml                     # Blueprint de implantação contínua no Render
```

---

## Vídeos de Demonstração

- **Sprint 0:** https://youtu.be/beN7E8f2aV0
- **Sprint 1:** https://youtu.be/X2H0X4-tDvo
- **Sprint 2:** *https://drive.google.com/file/d/1Zds8IWlNTOeG2hbLUBKyER1ZC-Y6NcAk/view?usp=sharing*
