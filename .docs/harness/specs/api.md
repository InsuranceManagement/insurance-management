# API detectada

## Convencoes globais

- Sem prefixo/versionamento global; porta padrao 8080.
- Swagger em `GET /docs`.
- Rotas protegidas exigem cookie JWT associado a uma sessao ativa, exceto as marcadas **Publica** abaixo e o Swagger.
- JSON e validado por `ValidationPipe` com transformacao, whitelist e rejeicao de propriedades extras.
- Listagens retornam arrays sem paginacao detectada.
- Deletes tabulares usam `DELETE` com corpo `{ "ids": string[] }`; Visit e a excecao individual.

## Rotas

### Base e usuarios

| Metodo | Path                     | Acesso  | Contrato resumido                           |
| ------ | ------------------------ | ------- | ------------------------------------------- |
| GET    | `/`                      | Publica | Retorna `Hello World!`                      |
| GET    | `/users/csrf`            | Publica | Gera token CSRF                             |
| POST   | `/users/login`           | Publica | Credenciais -> substitui a sessao ativa do cookie, quando valido, e define novo cookie |
| POST   | `/users/forgot-password` | Publica | E-mail -> resposta neutra também no cooldown ou falha de envio; throttling por IP continua aplicado |
| POST   | `/users/reset-password`  | Publica | Token + nova senha -> mensagem              |
| POST   | `/users/logout`          | JWT     | Revoga sessao atual e limpa cookie           |
| GET    | `/users/me`              | JWT     | Dados da conta autenticada                  |
| GET    | `/users/:id`             | JWT     | Somente a propria conta                     |
| PATCH  | `/users/:id`             | JWT     | Somente a propria conta; senha atual para alterar e-mail/senha |

Cada login cria um `sid` individual. Se o cookie recebido identificar uma sessao ativa, o login revoga essa sessao e cria a nova atomicamente; sem cookie valido, apenas cria uma sessao. A API valida existencia, titular, revogacao, expiracao e usuario ativo em toda requisicao protegida. Troca/reset de senha revoga as sessoes ativas do usuario. Uma rotina semanal, aos domingos as 02:00 em `America/Sao_Paulo`, remove sessoes expiradas ou revogadas.

### Cadastros principais

Cada grupo abaixo oferece `POST /recurso`, `GET /recurso`, `GET /recurso/:id`, `PATCH /recurso/:id` e `DELETE /recurso` batch:

| Recurso          | Path                   | Criacao                                                            |
| ---------------- | ---------------------- | ------------------------------------------------------------------ |
| Seguradoras      | `/insurance-companies` | `name`, `color` hexadecimal `#RRGGBB`                              |
| Tipos de produto | `/product-types`       | `name`, `description`                                              |
| Produtos         | `/products`            | `name`, `productTypeId`, `insuranceCompanyId`                      |
| Charts           | `/charts`              | `name`, `description`, `apiRoute`, `chartTypeId`, `order`, `unit?` |
| Chart types      | `/chart-types`         | `name`, `description`, `size`                                      |

Todos exigem JWT. Seguradoras, tipos de produto e produtos usam soft delete; charts e chart types usam delete fisico.

Produtos só podem ser criados ou atualizados com seguradora e tipo de produto ativos; referências existentes, mas excluídas, retornam HTTP 400. A exclusão em lote de seguradoras e tipos de produto também retorna HTTP 400, sem excluir parcialmente o lote, se algum item tiver produto ativo associado. Exclua ou transfira os produtos antes de excluir o pai; produtos já excluídos não bloqueiam.

### Clientes

| Metodo | Path                    | Contrato                                                  |
| ------ | ----------------------- | --------------------------------------------------------- |
| POST   | `/clients`              | Cria cliente                                              |
| GET    | `/clients`              | Clientes ativos com address e products                    |
| GET    | `/clients/:id`          | Cliente ativo com address e products                      |
| GET    | `/clients/:id/products` | Produtos ativos do cliente                                |
| PATCH  | `/clients/:id`          | Update parcial; address aninhado e products substituiveis |
| DELETE | `/clients`              | Soft delete batch                                         |

Criacao exige `name`, `email`, `phoneNumber`, `birthDate`, `address`; aceita `cpf?`, `cnpj?`, `productIds?`, mas ao menos CPF/CNPJ e obrigatorio. Address exige street, district, state, city e number; cep/complement sao opcionais.

### Leads

**Detectado:** `POST /leads` cria lead com nome e telefone. `GET /leads` lista leads ativos e `DELETE /leads` faz soft delete em lote. `POST /leads/:id/convert` exige JWT e os campos restantes de cliente (`email`, `birthDate`, `address`, `cpf?`, `cnpj?`, `productIds?`). Nome e telefone sao copiados do lead no servidor. A conversao cria o cliente e marca o lead como excluido na mesma transacao; lead inexistente ou inativo retorna 404. Evidencias: `backend/src/modules/lead/lead.controller.ts`, `backend/src/modules/client/services/client.service.ts`, `backend/src/modules/client/client.repository.ts`.

**Detectado:** apos salvar um lead, a API tenta enviar um aviso com nome e telefone ao endereco em `LEAD_NOTIFICATION_EMAIL`, usando a fila interna e as configuracoes `RESEND_API_KEY` e `RESEND_FROM`. A falha no envio nao desfaz o cadastro e e registrada no log; sem destinatario configurado, o envio nao e tentado. Evidencias: `backend/src/modules/lead/services/lead.service.ts`, `backend/src/modules/notifications/notifications.client.ts`.

### Visitas

| Metodo | Path          | Contrato                                            |
| ------ | ------------- | --------------------------------------------------- |
| POST   | `/visits`     | `name`, `description`, `clientId` UUID, `date` ISO  |
| GET    | `/visits`     | Filtros opcionais inclusivos `startDate`, `endDate` |
| GET    | `/visits/:id` | Uma visita                                          |
| PATCH  | `/visits/:id` | Campos parciais da criacao                          |
| DELETE | `/visits/:id` | Delete fisico; resposta 204                         |

### Dashboard

Todos sao `GET` protegidos:

- `/dashboard/kpi-total-clients`
- `/dashboard/kpi-total-products`
- `/dashboard/kpi-total-insurance-companies`
- `/dashboard/kpi-total-product-types`
- `/dashboard/clients-by-insurance-company`
- `/dashboard/clients-growth-by-month`
- `/dashboard/client-document-distribution`
- `/dashboard/client-age-range`
- `/dashboard/product-types-by-insurance-company`

Todas aceitam `startDate` e `endDate` opcionais, como limites inclusivos de `createdAt`. Os parametros devem ser informados juntos e `startDate` deve ser anterior ou igual a `endDate`; intervalo incompleto ou invertido retorna HTTP 400. Sem ambos, a API retorna o historico completo.

O periodo restringe clientes nas cinco agregacoes de clientes, produtos no KPI de produtos e no heatmap, seguradoras no respectivo KPI e tipos de produto no respectivo KPI. Seguradoras, produtos, clientes e tipos relacionados continuam sujeitos aos filtros de ativos usados pelas consultas. KPIs retornam numero; series retornam `ChartPoint[]`; o heatmap retorna seu payload proprio. As configuracoes seed de Chart apontam para essas rotas.

### Notificacoes

**Detectado:** `NotificationRuleModule` e importado pelo `AppModule`, registrando as rotas protegidas `GET/POST/DELETE /notification-rules`, `GET/PATCH /notification-rules/:id` e `POST /notification-rules/:id/preview`. O modulo verifica as regras na inicialização e a cada minuto, com controle diário no banco usando o fuso `America/Sao_Paulo`. Evidencias: `backend/src/app.module.ts`, `backend/src/modules/notification-rule/notification-rule.controller.ts`, `backend/src/modules/notification-rule/notification-rule.scheduler.ts`.

| Metodo | Path                           | Contrato                  |
| ------ | ------------------------------ | ------------------------- |
| GET    | `/notifications/logs`          | Logs locais               |
| GET    | `/notifications/templates`     | Lista templates locais    |
| POST   | `/notifications/templates`     | Cria template local       |
| PUT    | `/notifications/templates/:id` | Atualiza template local   |

O POST aceita `name`, `description` anulavel, `subject`, `body`, e opcionais `variableSchema`, `isActive`, `notificationTypeId`. O PUT exige as sete chaves; valores nulos de name, subject, body, isActive e notificationTypeId mantem o valor existente.

## Tipos e regras compartilhadas

- `UserResponseDto`: id, name, email, createdAt, updatedAt; nunca password.
- Password: minimo 8, com maiuscula, minuscula, numero e especial.
- Chart size: `1x1 | 2x1 | 4x4 | 8x4`.
- Respostas de create/get de entidades usam DTOs; updates/deletes de cadastros retornam vazio na implementacao atual.
- O contrato executavel mais atualizado e o Swagger gerado dos controllers/DTOs.

## Consumido pelo frontend

**Detectado:** `frontend/src/shared/constants/routes.ts` cobre auth, seguradoras, tipos de produto, produtos, clientes, charts-list, visits, regras de notificacao, templates e logs de notificacoes. Dashboard usa `apiRoute` retornado por Chart. Usuarios administrativos e chart types nao possuem telas frontend detectadas.

**Detectado:** a tela `/logs` consome `GET /notifications/logs` como `NotificationLog[]`, sem parametros de paginacao ou filtros no servidor. A busca, os filtros e a paginacao sao locais, com ordenacao decrescente por `timestamp`. Evidencias: `frontend/src/features/ApplicationLogs/models/notification-log.ts`, `frontend/src/features/ApplicationLogs/hooks/use-application-logs.ts`.
